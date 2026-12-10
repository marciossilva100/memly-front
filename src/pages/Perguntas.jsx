import { useState, useEffect, useRef } from "react"
import { Volume2, Mic, Square, RotateCcw, History, SkipForward, Send, MessageCircleQuestion, Ban, AlertCircle, Lightbulb, Keyboard, Loader2, Check, ArrowRight, BookOpen, Sparkles, Tag } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { playAudio, pararAudio } from "../utils/audioPlayer";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "react-i18next";
import useAudioRecorder from "../hooks/useAudioRecorder";
import AudioPreviewPlayer from "../components/AudioPreviewPlayer";
import PremiumModal from "../components/PremiumModal";
import DuvidaChat from "../components/DuvidaChat";
import TextoDestacado from "../components/TextoDestacado";
import VocabularioHintBalloon from "../components/VocabularioHintBalloon";
import VocabularioCategoriaModal from "../components/VocabularioCategoriaModal";
import IaLoading from "../components/IaLoading"

function corNota(nota) {
    if (nota >= 8) return "text-green-400 border-green-400/30 bg-green-400/10";
    if (nota >= 5) return "text-amber-400 border-amber-400/30 bg-amber-400/10";
    return "text-red-400 border-red-400/30 bg-red-400/10";
}

export default function Perguntas() {
    const { t } = useTranslation();
    const [loading, setLoading] = useState(false);
    // Indicador visual pro "Ouvir" - sem preload, o clique podia parecer
    // travado (nada acontece por 1-2s até a voz natural terminar de gerar).
    const [buscandoAudio, setBuscandoAudio] = useState(false);
    // true enquanto o áudio do "Ouvir" está tocando de verdade (depois da
    // busca/geração) - mostra ícone de parar em vez de alto-falante, e o
    // clique nesse estado interrompe em vez de tocar de novo. playAudio()
    // sempre resolve (nunca rejeita, mesmo interrompido por pararAudio() ou
    // por outra chamada mais recente - ver onpause em audioPlayer.js), então
    // o .finally() abaixo cobre todo caminho de término sozinho.
    const [tocandoOuvir, setTocandoOuvir] = useState(false);
    const [error, setError] = useState(null)
    const [audioVazio, setAudioVazio] = useState(false)
    const [perguntaEncerrada, setPerguntaEncerrada] = useState(false)
    const [questionId, setQuestionId] = useState(null)
    const [question, setQuestion] = useState('')
    const [questionTraducao, setQuestionTraducao] = useState('')
    const [questionDestacada, setQuestionDestacada] = useState(null)
    const [categoriaUsadaNome, setCategoriaUsadaNome] = useState(null)
    const [nivelIniciante, setNivelIniciante] = useState(false)
    const [exemploResposta, setExemploResposta] = useState('')
    const [mostrarExemplo, setMostrarExemplo] = useState(false)
    const [mostrarVocabulario, setMostrarVocabulario] = useState(false)
    const [flipped, setFlipped] = useState(false)
    const [numeroPergunta, setNumeroPergunta] = useState(null)
    const [totalPerguntas, setTotalPerguntas] = useState(null)
    const [resultado, setResultado] = useState(null)
    const [enviando, setEnviando] = useState(false)
    const [modoTexto, setModoTexto] = useState(false)
    const [respostaTexto, setRespostaTexto] = useState("")
    const jaBuscou = useRef(false);
    const navigate = useNavigate();
    const { user } = useAuth();

    const [premiumRequired, setPremiumRequired] = useState(false);
    const [limitReached, setLimitReached] = useState(false);
    const [mensagemLimite, setMensagemLimite] = useState(null);
    const [insufficientContent, setInsufficientContent] = useState(false);
    // Frases treinadas o bastante, mas curtas demais (ex: só "Trip") - motivo
    // diferente de "menos de 3 frases treinadas", precisa de outra tradução
    // (nunca mostra data.message direto, que é só texto em português pra
    // log/debug - quebraria os outros 14 idiomas do app).
    const [frasesCurtas, setFrasesCurtas] = useState(false);
    const [isPremiumModalOpen, setIsPremiumModalOpen] = useState(false);
    const [motivoPremium, setMotivoPremium] = useState(null);
    const API_URL = import.meta.env.VITE_API_URL;

    // Seletor de categoria (só aparece 1x por dia, mesmo padrão de
    // treinoIA.jsx/Frase do Dia) - obrigatório escolher 1 categoria,
    // sem opção de sorteio automático.
    const [mostrarSeletor, setMostrarSeletor] = useState(false);
    const [categorias, setCategorias] = useState([]);
    const [categoriasSelecionadas, setCategoriasSelecionadas] = useState([]);
    // true só quando a PRÓPRIA checagem "precisa escolher categoria" falha
    // (erro de rede) - nesse caso ainda não sabemos se o usuário precisa
    // escolher, então o botão de tentar de novo da tela de erro precisa
    // rechamar essa checagem, não fetchQuestion() direto (que geraria sem
    // categoria nenhuma - bug real reportado: falha nessa checagem caía
    // silenciosamente pra "sem categoria", puxando conteúdo de qualquer
    // categoria do usuário em vez de respeitar a escolhida).
    const [erroAoVerificarSeletor, setErroAoVerificarSeletor] = useState(false);

    // Modal "Vocabulário" (ao lado do "Ouvir") - lista as frases já
    // cadastradas nas categorias escolhidas pro treino, só o lado do idioma
    // que o aluno está aprendendo (texto_traduzido), como referência/consulta.
    const [vocabularioModalAberto, setVocabularioModalAberto] = useState(false);
    const [vocabularioFrases, setVocabularioFrases] = useState([]);
    const [carregandoVocabulario, setCarregandoVocabulario] = useState(false);
    const [erroVocabulario, setErroVocabulario] = useState(null);

    const { gravando, audioBlob, audioUrl, erro: erroGravacao, iniciarGravacao, pararGravacao, limpar } = useAudioRecorder();

    // Para o áudio em reprodução ao sair da tela (troca de rota) - sem isso,
    // o áudio seguia tocando mesmo depois do usuário já ter navegado embora.
    useEffect(() => () => pararAudio(), []);

    const fetchQuestion = (categoriaIds) => {
        setErroAoVerificarSeletor(false);
        setLoading(true);
        setError(null);
        setInsufficientContent(false);
        setAudioVazio(false);
        setPerguntaEncerrada(false);
        setFlipped(false);
        setModoTexto(false);
        setRespostaTexto("");
        setCategoriaUsadaNome(null);
        setMostrarExemplo(false);
        setExemploResposta('');
        limpar();

        const query = categoriaIds?.length > 0 ? `?category_ids=${categoriaIds.join(',')}` : '';

        fetch(`${API_URL}/controller/DailyQuestionController.php${query}`, {
            method: 'GET',
            headers: {
                "Authorization": "Bearer " + localStorage.getItem("token")
            },
        })
            .then(res => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return res.json();
            })
            .then(data => {
                if (!data.success) {
                    if (data.premium_necessario) {
                        setPremiumRequired(true);
                        setQuestion('');
                        setMotivoPremium("perguntas_ia");
                        setIsPremiumModalOpen(true);
                        return;
                    }
                    if (data.limite_atingido) {
                        setLimitReached(true);
                        setQuestion('');
                        setMensagemLimite(data.message || null);
                        return;
                    }
                    if (data.conteudo_insuficiente) {
                        setInsufficientContent(true);
                        setFrasesCurtas(Boolean(data.frases_curtas));
                        setQuestion('');
                        return;
                    }
                    // correcao_indisponivel = falha técnica pontual da IA (ex:
                // resposta vazia da API) - data.message nesse caso é só
                // texto de debug em português, nunca mostra direto (quebraria
                // os outros 15 idiomas do app).
                setError(data.correcao_indisponivel ? t("correction_unavailable_retry") : (data.message || t("unexpected_error")));
                    setQuestion('');
                    return;
                }

                setQuestionId(data.id);
                setQuestion(data.question);
                setQuestionTraducao(data.traducao || '');
                setQuestionDestacada(data.question_destacada || null);
                setNumeroPergunta(data.numero ?? null);
                setTotalPerguntas(data.total ?? null);
                setCategoriaUsadaNome(data.categoria_usada_nome || null);
                setNivelIniciante(!!data.nivel_iniciante);
                setExemploResposta(data.exemplo_resposta || '');
                // O backend sempre devolve a(s) categoria(s) de fato usada(s)
                // (da requisição ou da escolha de hoje já persistida) - sem
                // isso, categoriasSelecionadas ficava [] a partir da 2ª
                // pergunta do dia (quando não reenviamos category_ids),
                // quebrando o botão "Vocabulário".
                setCategoriasSelecionadas(data.categoria_ids || []);
            })
            .catch(err => {
                console.error(err);
                setError(t("could_not_generate_training"));
            })
            .finally(() => setLoading(false));
    };

    useEffect(() => {
        if (jaBuscou.current) return;
        jaBuscou.current = true;
        verificarSeletorCategoria();
    }, []);

    // Checagem leve (sem gerar nada) - só pergunta a categoria quando ainda
    // não existe pendente de hoje nem o limite diário foi atingido (mesmo
    // padrão de treinoIA.jsx/Frase do Dia).
    function verificarSeletorCategoria() {
        setLoading(true);

        fetch(`${API_URL}/controller/DailyQuestionController.php?action=precisa_escolher_categoria`, {
            headers: { "Authorization": "Bearer " + localStorage.getItem("token") }
        })
            .then(res => res.json())
            .then(data => {
                if (data.success && data.precisa_escolher) {
                    return fetch(`${API_URL}/controller/DailyQuestionController.php?action=listar_categorias`, {
                        headers: { "Authorization": "Bearer " + localStorage.getItem("token") }
                    })
                        .then(res => res.json())
                        .then(catData => {
                            const lista = catData.categorias || [];
                            if (lista.length === 0) {
                                // Sem categoria elegível nenhuma - mesma tela de
                                // conteúdo insuficiente de sempre, não faz
                                // sentido mostrar um seletor vazio.
                                setInsufficientContent(true);
                                setLoading(false);
                                return;
                            }
                            setCategorias(lista);
                            setMostrarSeletor(true);
                            setLoading(false);
                        });
                }

                fetchQuestion();
            })
            .catch(() => {
                // NUNCA cair pra fetchQuestion() sem categoria aqui - ainda
                // não sabemos se o usuário precisa escolher uma, então gerar
                // mesmo assim ignoraria a escolha dele (bug real: um erro de
                // rede nessa checagem silenciosamente devolvia conteúdo de
                // QUALQUER categoria, sem pedir nada). Mostra erro com opção
                // de tentar a checagem de novo.
                setErroAoVerificarSeletor(true);
                setError(t("server_connection_error"));
                setLoading(false);
            });
    }

    // Múltiplas categorias permitidas (até MAX_CATEGORIAS_ESCOLHA_MANUAL no
    // backend) - cada pergunta gerada usa só 1 delas por vez (sorteada no
    // backend a cada chamada, nunca mistura frases de categorias diferentes
    // na mesma pergunta - ver DailyQuestionController::getUserPhrases), mas
    // entre uma pergunta e outra a categoria usada varia. Mesmo limite do
    // backend (MAX_CATEGORIAS_ESCOLHA_MANUAL) - além dele o backend já
    // ignora o excedente silenciosamente, então trava aqui também pra não
    // deixar o aluno achar que selecionou mais do que realmente conta.
    const MAX_CATEGORIAS_ESCOLHA_MANUAL = 5;

    function alternarCategoria(id) {
        setCategoriasSelecionadas((prev) => {
            if (prev.includes(id)) {
                return prev.filter((catId) => catId !== id);
            }
            if (prev.length >= MAX_CATEGORIAS_ESCOLHA_MANUAL) {
                return prev;
            }
            return [...prev, id];
        });
    }

    function confirmarCategoria() {
        setMostrarSeletor(false);
        fetchQuestion(categoriasSelecionadas);
    }

    // Botão "Vocabulário" - busca todas as frases já cadastradas nas
    // categorias escolhidas pro treino (até 2, mesmo endpoint usado em
    // FrasesGeral.jsx pra listar frases de uma categoria por id) e junta
    // num só array, mais recentes primeiro.
    function abrirVocabulario() {
        setVocabularioModalAberto(true);
        buscarVocabulario();
    }

    function buscarVocabulario() {
        setCarregandoVocabulario(true);
        setErroVocabulario(null);

        Promise.all(
            categoriasSelecionadas.map((categoriaId) =>
                fetch(`${API_URL}/controller/frases.php`, {
                    method: 'POST',
                    headers: {
                        "Authorization": "Bearer " + localStorage.getItem("token")
                    },
                    body: JSON.stringify({ action: 'frasesgeral', category_id: categoriaId })
                }).then(res => {
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    return res.json();
                })
            )
        )
            .then((listas) => {
                const todas = listas.flat().sort((a, b) => b.id - a.id);
                setVocabularioFrases(todas);
            })
            .catch((err) => {
                console.error(err);
                setErroVocabulario(t("vocabulary_load_error"));
            })
            .finally(() => setCarregandoVocabulario(false));
    }

    // Marca a pergunta pendente atual como respondida (status_id=1) sem
    // nota - usado tanto pro botão "pular" (antes de responder) quanto pelo
    // "próxima pergunta" no feedback, quando a pergunta ainda estava
    // pendente de tentativa (ver proximaPergunta abaixo).
    async function marcarPendenteComoPulada() {
        try {
            const formData = new FormData();
            formData.append('action', 'skip');

            await fetch(`${API_URL}/controller/DailyQuestionController.php`, {
                method: 'POST',
                headers: {
                    "Authorization": "Bearer " + localStorage.getItem("token")
                },
                body: formData
            });
        } catch (err) {
            console.error(err);
        }
    }

    const handleSkip = async () => {
        await marcarPendenteComoPulada();
        setResultado(null);
        fetchQuestion(categoriasSelecionadas);
    };

    async function enviarResposta() {
        if (!audioBlob) return;

        setEnviando(true);
        setError(null);

        try {
            const formData = new FormData();
            formData.append('question_id', questionId);
            formData.append('audio', audioBlob, 'audio.webm');

            const res = await fetch(`${API_URL}/controller/DailyQuestionController.php`, {
                method: 'POST',
                headers: {
                    "Authorization": "Bearer " + localStorage.getItem("token")
                },
                body: formData
            });

            const data = await res.json();

            if (!data.success) {
                // correcao_indisponivel = falha técnica pontual da IA (ex:
                // resposta vazia da API) - data.message nesse caso é só
                // texto de debug em português, nunca mostra direto (quebraria
                // os outros 15 idiomas do app).
                setError(data.correcao_indisponivel ? t("correction_unavailable_retry") : (data.message || t("unexpected_error")));
                if (data.audio_vazio) {
                    setAudioVazio(true);
                }
                if (data.pode_tentar_novamente === false) {
                    setPerguntaEncerrada(true);
                }
                return;
            }

            setResultado(data);
        } catch (err) {
            console.error(err);
            setError(t("server_connection_error"));
        } finally {
            setEnviando(false);
        }
    }

    async function enviarRespostaTexto() {
        if (!respostaTexto.trim()) return;

        setEnviando(true);
        setError(null);

        try {
            const formData = new FormData();
            formData.append('action', 'responder_texto');
            formData.append('question_id', questionId);
            formData.append('resposta', respostaTexto);

            const res = await fetch(`${API_URL}/controller/DailyQuestionController.php`, {
                method: 'POST',
                headers: {
                    "Authorization": "Bearer " + localStorage.getItem("token")
                },
                body: formData
            });

            const data = await res.json();

            if (!data.success) {
                // correcao_indisponivel = falha técnica pontual da IA (ex:
                // resposta vazia da API) - data.message nesse caso é só
                // texto de debug em português, nunca mostra direto (quebraria
                // os outros 15 idiomas do app).
                setError(data.correcao_indisponivel ? t("correction_unavailable_retry") : (data.message || t("unexpected_error")));
                if (data.pode_tentar_novamente === false) {
                    setPerguntaEncerrada(true);
                }
                return;
            }

            setResultado(data);
        } catch (err) {
            console.error(err);
            setError(t("server_connection_error"));
        } finally {
            setEnviando(false);
        }
    }

    async function proximaPergunta() {
        // Se a pergunta atual ainda pode ser tentada de novo (nota baixa,
        // mas sobrou tentativa), ela continua "pendente" (status_id=0) no
        // backend - sem marcar como pulada aqui, fetchQuestion() reaproveita
        // essa MESMA pendente (getPendente() em DailyQuestionOpenAI.php,
        // pensado pra sobreviver a um recarregamento de página) em vez de
        // gerar uma nova, fazendo "Próxima pergunta" voltar pra mesma
        // pergunta (reportado pelo usuário). Quando pode_tentar_novamente é
        // false, a pergunta já foi marcada como respondida (status_id=1)
        // pelo próprio backend na hora de avaliar - não precisa pular de novo.
        if (resultado?.pode_tentar_novamente) {
            await marcarPendenteComoPulada();
        }
        setResultado(null);
        fetchQuestion(categoriasSelecionadas);
    }

    function tentarNovamente() {
        setResultado(null);
        setRespostaTexto("");
        limpar();
    }

    if (loading) {
        return <IaLoading />;
    }

    if (premiumRequired) {
        return (
            <div className="h-screen from-gray-900 to-gray-800 bg-gradient-to-br">
                <PremiumModal
                    isOpen={isPremiumModalOpen}
                    setIsPremiumModalOpen={setIsPremiumModalOpen}
                    onClose={() => navigate('/home')}
                    motivo={motivoPremium}
                />
            </div>
        );
    }

    if (mostrarSeletor) {
        return (
            <div className="h-dvh flex flex-col from-gray-900 to-gray-800 bg-gradient-to-br">
                <div className="flex-1 overflow-y-auto px-5 pt-8 pb-40">
                    <div className="flex flex-col items-center text-center mb-6">
                        <div className="w-14 h-14 rounded-full bg-[#4cb8c4]/10 border border-[#4cb8c4]/30 flex items-center justify-center mb-4">
                            <MessageCircleQuestion className="w-6 h-6 text-[#4cb8c4]" />
                        </div>
                        <h1 className="text-lg font-semibold text-white mb-1">{t("category_selector_title")}</h1>
                        <p className="text-gray-400 text-sm max-w-xs">{t("category_selector_subtitle_perguntas")}</p>
                    </div>

                    <div className="flex flex-col gap-2.5">
                        {categorias.map((cat) => {
                            const selecionada = categoriasSelecionadas.includes(cat.categoria_id);
                            return (
                                <button
                                    key={cat.categoria_id}
                                    type="button"
                                    onClick={() => alternarCategoria(cat.categoria_id)}
                                    className={`flex items-center gap-3 rounded-xl border px-4 py-3.5 text-left transition-colors ${selecionada
                                        ? "border-[#4cb8c4] bg-[#4cb8c4]/10"
                                        : "border-gray-700 bg-gray-800/50 hover:bg-gray-700/50"
                                        }`}
                                >
                                    <div className="flex-1 min-w-0">
                                        <p className="text-white text-sm font-medium truncate">{cat.categoria || t("uncategorized")}</p>
                                        <p className="text-gray-400 text-xs">{cat.total} {t("phrases_count_label")}</p>
                                    </div>
                                    {selecionada && <Check className="w-5 h-5 text-[#4cb8c4] shrink-0" />}
                                </button>
                            );
                        })}
                    </div>
                </div>

                <div className="fixed bottom-0 left-0 w-full px-6 py-4 bg-gradient-to-t from-gray-900 via-gray-900/95 to-transparent">
                    <button
                        onClick={confirmarCategoria}
                        disabled={categoriasSelecionadas.length === 0}
                        className="px-6 py-3.5 w-full rounded-full bg-[#4cb8c4] hover:bg-[#3da5b0] disabled:opacity-40 text-white font-medium flex items-center justify-center gap-2 transition-colors"
                    >
                        {t("category_selector_generate_chosen")}
                        <ArrowRight className="w-4 h-4" />
                    </button>
                </div>
            </div>
        );
    }

    if (insufficientContent) {
        return (
            <div className="h-screen flex flex-col items-center justify-center text-center p-6 from-gray-900 to-gray-800 bg-gradient-to-br">
                <div className="w-16 h-16 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center mb-5">
                    <AlertCircle className="w-8 h-8 text-amber-400" />
                </div>

                <h1 className="text-xl font-semibold text-white mb-2">
                    {t("insufficient_content")}
                </h1>
                <p className="text-gray-400 text-sm max-w-xs">
                    {frasesCurtas ? t("add_longer_phrases_hint") : t("add_more_phrases_hint")}
                </p>

                <button
                    onClick={() => navigate(-1)}
                    className="mt-8 px-6 py-3 rounded-full bg-[#4cb8c4] hover:bg-[#3da5b0] text-white font-medium transition-colors"
                >
                    {t("back")}
                </button>
            </div>
        );
    }

    if (error && !question) {
        return (
            <div className="h-screen flex flex-col items-center justify-center text-center p-6 from-gray-900 to-gray-800 bg-gradient-to-br">
                <div className="w-16 h-16 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center mb-5">
                    <AlertCircle className="w-8 h-8 text-amber-400" />
                </div>

                <h1 className="text-xl font-semibold text-white mb-2">
                    {t("unexpected_error")}
                </h1>
                <p className="text-gray-400 text-sm max-w-xs">
                    {error}
                </p>

                <div className="mt-8 flex flex-col gap-3 w-full max-w-xs">
                    <button
                        onClick={() => erroAoVerificarSeletor ? verificarSeletorCategoria() : fetchQuestion(categoriasSelecionadas)}
                        className="px-6 py-3 rounded-full bg-[#4cb8c4] hover:bg-[#3da5b0] text-white font-medium transition-colors"
                    >
                        {t("try_again")}
                    </button>
                    <button
                        onClick={() => navigate(-1)}
                        className="px-6 py-3 rounded-full bg-gray-800/50 backdrop-blur-sm border border-gray-700 text-white font-medium transition-colors"
                    >
                        {t("back")}
                    </button>
                </div>
            </div>
        );
    }

    // LIMITE ATINGIDO
    if (limitReached) {
        const limiteVitalicio = user?.plano === 3;

        return (
            <div className="h-screen flex flex-col items-center justify-center text-center p-6 from-gray-900 to-gray-800 bg-gradient-to-br relative">
                {/* Histórico como link discreto no canto, não na pilha de
                    botões principal - competia visualmente com a narrativa
                    de limite/upsell, sem ter relação nenhuma com ela (pedido
                    do usuário). Mesmo estilo/posição do botão de histórico já
                    usado no cabeçalho da tela normal de treino. */}
                <button
                    onClick={() => navigate('/perguntasia/historico')}
                    className="absolute top-6 right-6 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gray-800/50 backdrop-blur-sm border border-gray-700 text-gray-300 text-xs hover:bg-gray-700/50 transition-colors"
                >
                    <History className="w-3.5 h-3.5" />
                    {t("view_history")}
                </button>

                <div className="w-16 h-16 rounded-full bg-red-500/10 border border-red-500/30 flex items-center justify-center mb-5">
                    <Ban className="w-8 h-8 text-red-400" />
                </div>

                <h1 className="text-xl font-semibold text-white mb-2">
                    {t("daily_limit_reached")}
                </h1>
                <p className="text-gray-400 text-sm max-w-xs">
                    {mensagemLimite || t("come_back_tomorrow")}
                </p>

                {limiteVitalicio && (
                    <div className="mt-4 rounded-xl border border-[#4cb8c4]/30 bg-[#4cb8c4]/10 px-4 py-3 max-w-xs">
                        <p className="text-[#4cb8c4] text-sm font-medium">{t("daily_limit_premium_hint_perguntas")}</p>
                    </div>
                )}

                {/* Uma tela só, sem modal separado por cima - mesmo ajuste já
                    feito em treinoIA.jsx/TraducaoReversa.jsx (ver comentário
                    lá): o limitado via o mesmo aviso duas vezes (um modal
                    "Créditos esgotados" logo de cara, e essa mesma tela por
                    trás dele). Pro limitado, o botão já vira direto pra
                    "assinar premium"; pro premium, continua "Voltar". */}
                <div className="mt-8 flex flex-col gap-3 w-full max-w-xs">
                    {limiteVitalicio ? (
                        <button
                            onClick={() => {
                                setMotivoPremium("perguntas_ia");
                                setIsPremiumModalOpen(true);
                            }}
                            className="px-6 py-3 rounded-full bg-gradient-to-r from-[#4cb8c4] to-[#085078] hover:from-[#3da5b0] hover:to-[#064060] text-white font-bold shadow-lg shadow-[#4cb8c4]/20 transition-all flex items-center justify-center gap-2 group"
                        >
                            <Sparkles className="w-4 h-4" />
                            {t("daily_limit_premium_cta")}
                            <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                        </button>
                    ) : (
                        <button
                            onClick={() => navigate(-1)}
                            className="px-6 py-3 rounded-full bg-gray-800/50 backdrop-blur-sm border border-gray-700 text-white font-medium transition-colors"
                        >
                            {t("back")}
                        </button>
                    )}
                    <button
                        onClick={() => navigate('/home')}
                        className="px-6 py-3 rounded-full text-gray-400 hover:text-white transition-colors"
                    >
                        {t("back_to_home")}
                    </button>
                </div>

                <PremiumModal
                    isOpen={isPremiumModalOpen}
                    setIsPremiumModalOpen={setIsPremiumModalOpen}
                    onClose={() => setIsPremiumModalOpen(false)}
                    motivo={motivoPremium}
                />
            </div>
        );
    }

    return (
        <div className="p-4 justify-center w-full px-6 h-screen flex flex-col h-dvh from-gray-900 to-gray-800 bg-gradient-to-br">
            <div className="flex-1 overflow-y-auto scrollbar-hide pb-40">
                <div className="relative mb-6 flex items-center justify-between">
                    <div
                        className="cursor-pointer"
                        onClick={() => navigate(-1)}
                    >
                        <i className="bi bi-arrow-left text-2xl text-white"></i>
                    </div>

                    <button
                        onClick={() => navigate('/perguntasia/historico')}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gray-800/50 backdrop-blur-sm border border-gray-700 text-gray-300 text-xs hover:bg-gray-700/50 transition-colors"
                    >
                        <History className="w-3.5 h-3.5" />
                        {t("view_history")}
                    </button>
                </div>

                <h1 className="flex items-center justify-center gap-2 text-lg font-semibold text-white text-center mb-1">
                    <MessageCircleQuestion className="w-5 h-5 text-[#4cb8c4]" />
                    {t("questions_training")}
                </h1>
                <p className="text-gray-400 text-xs text-center mb-2 px-4">
                    {t("questions_training_desc")}
                </p>

                {/* Categoria que de fato gerou essa pergunta (só vem preenchida
                    quando dá pra apontar 1 única - ver comentário no backend em
                    DailyQuestionController::$categoriaUsadaId). max-w-[80%] +
                    truncate pra nunca estourar a largura em tela pequena,
                    mesmo com nome de categoria longo. */}
                {categoriaUsadaNome && (
                    <div className="flex justify-center mb-2">
                        <span className="inline-flex items-center gap-1.5 max-w-[80%] px-3 py-1 rounded-full bg-gray-800/50 border border-gray-700 text-gray-300 text-xs">
                            <Tag className="w-3 h-3 shrink-0" />
                            <span className="truncate">{categoriaUsadaNome}</span>
                        </span>
                    </div>
                )}

                {/* Pro iniciante, a dica de exemplo de resposta (abaixo) já é o
                    apoio principal - manter os dois "Dica" juntos na tela
                    confunde e é redundante, por isso some aqui pra quem é
                    iniciante (intermediário/avançado continuam vendo normal). */}
                {questionDestacada && !resultado && !nivelIniciante && (
                    <div className="flex flex-col items-center mt-4 mb-4 gap-1.5">
                        <div className="relative">
                            <button
                                type="button"
                                onClick={() => setMostrarVocabulario(prev => !prev)}
                                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs transition-colors ${
                                    mostrarVocabulario
                                        ? "bg-[#4cb8c4]/10 border-[#4cb8c4]/30 text-[#4cb8c4]"
                                        : "bg-gray-800/50 border-gray-700 text-gray-400 hover:bg-gray-700/50"
                                }`}
                            >
                                <Lightbulb className="w-3.5 h-3.5" />
                                {t("toggle_vocabulary_hint")}
                            </button>
                            <VocabularioHintBalloon />
                        </div>
                        {mostrarVocabulario && !questionDestacada.some(t => t.destaque) && (
                            <p className="text-gray-500 text-xs">{t("no_vocabulary_matched")}</p>
                        )}
                    </div>
                )}

                {nivelIniciante && exemploResposta && !resultado && (
                    <div className="flex flex-col items-center mt-2 mb-4 gap-1.5">
                        <button
                            type="button"
                            onClick={() => setMostrarExemplo(prev => !prev)}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs transition-colors ${
                                mostrarExemplo
                                    ? "bg-[#4cb8c4]/10 border-[#4cb8c4]/30 text-[#4cb8c4]"
                                    : "bg-gray-800/50 border-gray-700 text-gray-400 hover:bg-gray-700/50"
                            }`}
                        >
                            <Lightbulb className="w-3.5 h-3.5" />
                            {t("hint_button")}
                        </button>
                        {mostrarExemplo && (
                            <div className="w-full max-w-sm rounded-xl border border-gray-700 bg-gray-900/40 px-4 py-3">
                                <p className="text-[#4cb8c4] text-xs mb-1 uppercase tracking-wide font-semibold">{t("example_answer_label")}</p>
                                <p className="text-white leading-relaxed">{exemploResposta}</p>
                            </div>
                        )}
                    </div>
                )}

                {!resultado &&
                    <div>
                        {/* card-cresce-com-texto (ver index.css) - pergunta gerada por IA tem
                            tamanho variável; o card cresce de verdade com o texto (sem scroll,
                            sem cortar) em vez da altura fixa do card de flip padrão. Classe
                            extra isolada - não afeta Flashcards/Digitar Texto/Emparelhar. */}
                        <div className="perspective flex justify-center">
                            <div className="flashcard w-full min-h-[260px]">
                                <div
                                    className={`card card-cresce-com-texto w-full h-full ${flipped ? "flip" : ""}`}
                                    onClick={() => setFlipped(!flipped)}
                                    style={{ cursor: "pointer" }}
                                >
                                    <div className="card-front rounded-2xl border border-gray-700 bg-gradient-to-br from-[#233245] to-[#0d1425] px-6 py-5 shadow-md flex flex-col items-center gap-2">
                                        <div className="flex items-center justify-between w-full shrink-0">
                                            <div className="w-10 h-10 rounded-full bg-[#4cb8c4]/10 border border-[#4cb8c4]/30 flex items-center justify-center">
                                                <MessageCircleQuestion className="w-5 h-5 text-[#4cb8c4]" />
                                            </div>
                                            {numeroPergunta && totalPerguntas && (
                                                <span className="text-xs text-gray-400 font-medium px-2.5 py-1 rounded-full bg-gray-800/60 border border-gray-700">
                                                    {t("question_counter", { numero: numeroPergunta, total: totalPerguntas })}
                                                </span>
                                            )}
                                        </div>

                                        <div className="flex-1 w-full flex items-center">
                                            <p className="text-lg [@media(max-height:700px)]:text-base text-white leading-relaxed text-center w-full">
                                                <TextoDestacado tokens={mostrarVocabulario ? questionDestacada : null} texto={question} />
                                            </p>
                                        </div>
                                    </div>

                                    <div className="card-back rounded-2xl border border-gray-700 bg-gradient-to-br from-[#0d1425] to-[#233245] px-6 py-5 shadow-md flex flex-col items-center gap-2">
                                        <div className="flex-1 w-full flex items-center">
                                            <p className="text-lg [@media(max-height:700px)]:text-base text-white leading-relaxed text-center w-full">{questionTraducao}</p>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <p className="text-center text-gray-500 text-xs mt-2">{t("tap_card_to_flip")}</p>
                        {user?.plano === 3 && (
                            <p className="text-center text-[#4cb8c4] text-xs mt-1">{t("longer_text_premium_hint")}</p>
                        )}

                        <div className="flex justify-center gap-2 mt-3">
                            {/* Só na frente (idioma que o aluno está aprendendo, campo "question" -
                                CONFIRMADO no backend: DailyQuestionOpenAI::obterPergunta escreve
                                "question" em idiomaNome=getIdiomaAprendendo, e "traducao"/
                                questionTraducao em idiomaNativoNome. O verso (questionTraducao) é
                                o NATIVO - nunca tem botão de ouvir nos treinos de IA (texto
                                gerado passa fácil de 200 caracteres no intermediário/avançado, e
                                o fallback de voz padrão - API não-oficial do Google - rejeita
                                isso, falhando em silêncio). */}
                            {!flipped && (
                                <button
                                    disabled={buscandoAudio}
                                    onClick={() => {
                                        if (tocandoOuvir) {
                                            pararAudio();
                                            setTocandoOuvir(false);
                                            return;
                                        }
                                        setBuscandoAudio(true);
                                        playAudio(question, user, true, null, false, false, () => {
                                            setBuscandoAudio(false);
                                            setTocandoOuvir(true);
                                        }, "vozNaturalIa")
                                            .finally(() => {
                                                setBuscandoAudio(false);
                                                setTocandoOuvir(false);
                                            });
                                    }}
                                    className="shrink-0 inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#4cb8c4]/10 border border-[#4cb8c4]/30 text-[#4cb8c4] text-xs hover:bg-[#4cb8c4]/20 transition-colors disabled:opacity-70"
                                >
                                    {buscandoAudio ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : tocandoOuvir ? <Square className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                                    {buscandoAudio ? t("generating_audio") : tocandoOuvir ? t("stop") : t("listen")}
                                </button>
                            )}

                            {!flipped && categoriasSelecionadas.length > 0 && (
                                <button
                                    type="button"
                                    onClick={abrirVocabulario}
                                    className="shrink-0 inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-gray-800/50 border border-gray-700 text-gray-300 text-xs hover:bg-gray-700/50 transition-colors"
                                >
                                    <BookOpen className="w-3.5 h-3.5" />
                                    {t("vocabulary_button")}
                                </button>
                            )}
                        </div>

                        <div className={`mt-10 flex flex-col items-center gap-4 ${flipped ? "hidden" : ""}`}>
                            {!modoTexto && !audioUrl && !gravando && (
                                <div className="flex items-center gap-4">
                                    <button
                                        onClick={() => { setError(null); setAudioVazio(false); iniciarGravacao(); }}
                                        className="relative w-14 h-14 rounded-full bg-[#4cb8c4] hover:bg-[#3da5b0] flex items-center justify-center shadow-lg shadow-[#4cb8c4]/20 transition"
                                    >
                                        <Mic className="w-5 h-5 text-white" />
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => { setError(null); setModoTexto(true); }}
                                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gray-800/50 backdrop-blur-sm border border-gray-700 text-gray-300 text-xs hover:bg-gray-700/50 transition-colors"
                                    >
                                        <Keyboard className="w-3.5 h-3.5" />
                                        {t("type_answer")}
                                    </button>
                                </div>
                            )}

                            {!modoTexto && gravando && (
                                <button
                                    onClick={pararGravacao}
                                    className="relative w-14 h-14 rounded-full bg-red-600 flex items-center justify-center shadow-lg"
                                >
                                    <span className="absolute inset-0 rounded-full bg-red-500 animate-ping opacity-75"></span>
                                    <Square className="w-5 h-5 text-white relative z-10" />
                                </button>
                            )}

                            {!modoTexto && gravando && (
                                <p className="text-red-400 text-sm font-medium">{t("recording_in_progress")}</p>
                            )}

                            {!modoTexto && !gravando && !audioUrl && (
                                <p className="text-gray-500 text-xs text-center max-w-[220px]">{t("tap_mic_to_answer")}</p>
                            )}

                            {!modoTexto && audioUrl && !gravando && !perguntaEncerrada && (
                                <div className="w-full flex flex-col items-center gap-3">
                                    <AudioPreviewPlayer src={audioUrl} />

                                    <div className="flex flex-col gap-3 w-full">
                                        {!audioVazio && (
                                            <button
                                                onClick={enviarResposta}
                                                disabled={enviando}
                                                className="w-full px-4 py-2.5 rounded-full bg-[#4cb8c4] hover:bg-[#3da5b0] disabled:opacity-50 text-white text-lg font-medium flex items-center justify-center gap-2 transition-colors"
                                            >
                                                <Send className="w-4 h-4" />
                                                {enviando ? t("sending") : t("send")}
                                            </button>
                                        )}

                                        <button
                                            onClick={() => { setError(null); setAudioVazio(false); limpar(); }}
                                            className="w-full px-4 py-2.5 rounded-full bg-gray-800/50 backdrop-blur-sm border border-gray-700 text-white text-lg font-medium flex items-center justify-center gap-2 hover:bg-gray-700/50 transition-colors"
                                        >
                                            <RotateCcw className="w-4 h-4" />
                                            {t("re_record")}
                                        </button>
                                    </div>
                                </div>
                            )}

                            {modoTexto && !perguntaEncerrada && (
                                <div className="w-full flex flex-col items-center gap-3">
                                    <textarea
                                        value={respostaTexto}
                                        onChange={(e) => setRespostaTexto(e.target.value)}
                                        placeholder={t("type_answer_placeholder")}
                                        rows={3}
                                        className="w-full px-4 py-3 rounded-xl bg-gray-800/50 backdrop-blur-sm border border-gray-700 text-white text-base placeholder:text-gray-500 focus:outline-none focus:border-[#4cb8c4] resize-none"
                                    />

                                    <div className="flex flex-col gap-3 w-full">
                                        <button
                                            onClick={enviarRespostaTexto}
                                            disabled={enviando || !respostaTexto.trim()}
                                            className="w-full px-4 py-2.5 rounded-full bg-[#4cb8c4] hover:bg-[#3da5b0] disabled:opacity-50 text-white text-lg font-medium flex items-center justify-center gap-2 transition-colors"
                                        >
                                            <Send className="w-4 h-4" />
                                            {enviando ? t("sending") : t("send")}
                                        </button>

                                        <button
                                            onClick={() => { setError(null); setModoTexto(false); setRespostaTexto(""); }}
                                            className="w-full px-4 py-2.5 rounded-full bg-gray-800/50 backdrop-blur-sm border border-gray-700 text-white text-lg font-medium flex items-center justify-center gap-2 hover:bg-gray-700/50 transition-colors"
                                        >
                                            <Mic className="w-4 h-4" />
                                            {t("answer_by_voice")}
                                        </button>
                                    </div>
                                </div>
                            )}

                            {perguntaEncerrada && (
                                <p className="text-gray-400 text-xs text-center max-w-[220px]">{t("next_question")} ↓</p>
                            )}

                            {erroGravacao && (
                                <p className="text-red-400 text-xs text-center">{erroGravacao}</p>
                            )}

                            {error && (
                                <p className="text-red-400 text-xs text-center">{error}</p>
                            )}
                        </div>
                    </div>
                }

                {resultado &&
                    <div className="flex flex-col gap-3">
                        <div className="flex flex-col items-center py-2 gap-1">
                            <p className="text-gray-500 text-xs uppercase tracking-wide">{t("grade_label")}</p>
                            <span className={`text-4xl font-bold px-5 py-2 rounded-2xl border ${corNota(resultado.nota)}`}>
                                {resultado.nota}<span className="text-lg opacity-70">/10</span>
                            </span>
                        </div>

                        <div className="bg-gray-800/50 backdrop-blur-sm border border-gray-700 rounded-xl p-4">
                            <p className="text-gray-500 text-xs mb-1 uppercase tracking-wide">{t("question_label")}</p>
                            <p className="text-white">{question}</p>
                        </div>

                        <div className="bg-gray-800/50 backdrop-blur-sm border border-gray-700 rounded-xl p-4">
                            <p className="text-gray-500 text-xs mb-1 uppercase tracking-wide">{t("transcription_label")}</p>
                            <p className="text-white italic">"{resultado.transcricao}"</p>
                        </div>

                        <div className="rounded-xl border border-gray-700 bg-gradient-to-br from-[#233245] to-[#0d1425] p-4">
                            <p className="text-[#4cb8c4] text-xs mb-1 uppercase tracking-wide font-semibold">{t("feedback_label")}</p>
                            <p className="text-white leading-relaxed">{resultado.feedback}</p>
                        </div>

                        {!resultado.pode_tentar_novamente && resultado.resposta_ideal &&
                            <div className="rounded-xl border border-green-800/50 bg-gradient-to-br from-[#1c3a2e] to-[#0d1425] p-4">
                                <p className="text-green-400 text-xs mb-1 uppercase tracking-wide font-semibold">{t("ideal_answer_label")}</p>
                                <p className="text-white leading-relaxed">{resultado.resposta_ideal}</p>
                            </div>
                        }

                        <DuvidaChat questionId={questionId} />
                    </div>
                }
            </div>

            {!resultado &&
                <div className="fixed bottom-0 left-0 w-full px-6 py-4 text-center bg-gradient-to-t from-gray-900 via-gray-900/95 to-transparent">
                    <button
                        onClick={handleSkip}
                        disabled={gravando}
                        className="px-6 py-3 rounded-full bg-gray-800/50 backdrop-blur-sm border border-gray-700 text-white w-full flex items-center justify-center gap-2 hover:bg-gray-700/50 disabled:opacity-50 transition-colors">
                        <SkipForward className="w-4 h-4" />
                        {t("next_question")}
                    </button>
                </div>
            }

            {resultado && resultado.pode_tentar_novamente &&
                <div className="fixed bottom-0 left-0 w-full px-6 py-4 flex flex-col gap-3 bg-gradient-to-t from-gray-900 via-gray-900/95 to-transparent">
                    <button
                        onClick={tentarNovamente}
                        className="px-6 py-3 w-full rounded-full bg-[#4cb8c4] hover:bg-[#3da5b0] text-white font-medium flex items-center justify-center gap-2 transition-colors">
                        <RotateCcw className="w-4 h-4" />
                        {t("try_again")}
                    </button>
                    <button
                        onClick={proximaPergunta}
                        className="px-6 py-3 w-full rounded-full bg-gray-800/50 backdrop-blur-sm border border-gray-700 text-white flex items-center justify-center gap-2 hover:bg-gray-700/50 transition-colors">
                        <SkipForward className="w-4 h-4" />
                        {t("next_question")}
                    </button>
                </div>
            }

            {resultado && !resultado.pode_tentar_novamente &&
                <div className="fixed bottom-0 left-0 w-full px-6 py-4 text-center bg-gradient-to-t from-gray-900 via-gray-900/95 to-transparent">
                    <button
                        onClick={proximaPergunta}
                        className="px-6 py-3 w-full rounded-full bg-[#4cb8c4] hover:bg-[#3da5b0] text-white font-medium transition-colors">
                        {t("next_question")}
                    </button>
                </div>
            }

            <PremiumModal
                isOpen={isPremiumModalOpen}
                setIsPremiumModalOpen={setIsPremiumModalOpen}
                onClose={() => { setIsPremiumModalOpen(false); setMotivoPremium(null); }}
                motivo={motivoPremium}
            />

            <VocabularioCategoriaModal
                isOpen={vocabularioModalAberto}
                onClose={() => setVocabularioModalAberto(false)}
                frases={vocabularioFrases}
                loading={carregandoVocabulario}
                erro={erroVocabulario}
                onTentarNovamente={buscarVocabulario}
                user={user}
            />
        </div>
    )
}
