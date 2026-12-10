import { useState, useEffect, useRef, useMemo } from "react"
import { Volume2, Mic, Square, RotateCcw, History, SkipForward, Send, Languages, Ban, AlertCircle, Keyboard, Loader2, Check, ArrowRight, Sparkles, Tag, Lightbulb } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { playAudio, pararAudio } from "../utils/audioPlayer";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "react-i18next";
import useAudioRecorder from "../hooks/useAudioRecorder";
import AudioPreviewPlayer from "../components/AudioPreviewPlayer";
import PremiumModal from "../components/PremiumModal";
import IaLoading from "../components/IaLoading"

function corNota(nota) {
    if (nota >= 8) return "text-green-400 border-green-400/30 bg-green-400/10";
    if (nota >= 5) return "text-amber-400 border-amber-400/30 bg-amber-400/10";
    return "text-red-400 border-red-400/30 bg-red-400/10";
}

// Mesma estrutura de Perguntas.jsx (loading/premium/limite/conteúdo
// insuficiente/erro/tela principal), com duas diferenças deliberadas: (1)
// sem flip de card - o gabarito só aparece DEPOIS de responder, senão o
// exercício vira cópia; (2) sem botão "Ouvir" - o texto já está no idioma
// nativo do usuário, ele já entende lendo, não há ganho em sintetizar áudio.
export default function TraducaoReversa() {
    const { t } = useTranslation();
    const [loading, setLoading] = useState(false);
    // Indicador visual pro "Ouvir" - sem preload, o clique podia parecer
    // travado (nada acontece por 1-2s até o áudio terminar de gerar).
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
    const [textoEncerrado, setTextoEncerrado] = useState(false)
    const [id, setId] = useState(null)
    const [textoNativo, setTextoNativo] = useState('')
    const [idiomaAlvo, setIdiomaAlvo] = useState('')
    const [numero, setNumero] = useState(null)
    const [total, setTotal] = useState(null)
    const [resultado, setResultado] = useState(null)
    const [enviando, setEnviando] = useState(false)
    const [modoTexto, setModoTexto] = useState(false)
    const [respostaTexto, setRespostaTexto] = useState("")
    // "Não sei" - desiste do texto atual sem responder, vira o card e mostra
    // o gabarito direto. flipped controla a virada visual do card (mesmas
    // classes de Perguntas.jsx); depois disso nenhuma resposta é mais aceita.
    const [naoSeiClicado, setNaoSeiClicado] = useState(false)
    const [traducaoGabarito, setTraducaoGabarito] = useState('')
    const [categoriaUsadaNome, setCategoriaUsadaNome] = useState(null)
    const [nivelIniciante, setNivelIniciante] = useState(false)
    // Só existe quando nivel_iniciante=true (backend só devolve pro
    // iniciante) - dica opcional em palavras embaralhadas, diferente de
    // traducaoGabarito (gabarito completo, só depois de "Não sei").
    const [gabaritoDica, setGabaritoDica] = useState('')
    const [mostrarDicaPalavras, setMostrarDicaPalavras] = useState(false)
    const [flipped, setFlipped] = useState(false)
    const jaBuscou = useRef(false);
    const navigate = useNavigate();
    const { user } = useAuth();

    const [premiumRequired, setPremiumRequired] = useState(false);
    const [limitReached, setLimitReached] = useState(false);
    const [mensagemLimite, setMensagemLimite] = useState(null);
    const [insufficientContent, setInsufficientContent] = useState(false);
    const [frasesCurtas, setFrasesCurtas] = useState(false);
    const [isPremiumModalOpen, setIsPremiumModalOpen] = useState(false);
    const [motivoPremium, setMotivoPremium] = useState(null);
    const API_URL = import.meta.env.VITE_API_URL;

    // Palavras do gabarito embaralhadas - mesmo algoritmo de
    // DigitarTexto.jsx (seed determinístico, não Math.random() direto, por
    // regra react-hooks/purity). Só existe quando gabaritoDica vem
    // preenchido (nivel_iniciante=true), senão fica vazio e o botão de
    // dica some (gated por palavrasDica.length >= 3 na renderização).
    const palavrasDica = useMemo(() => {
        const texto = gabaritoDica || "";
        const palavras = texto.split(/\s+/).filter(Boolean);

        let seed = 0;
        for (let i = 0; i < texto.length; i++) {
            seed = (seed * 31 + texto.charCodeAt(i)) >>> 0;
        }

        function proximoAleatorio() {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            return seed / 4294967296;
        }

        for (let i = palavras.length - 1; i > 0; i--) {
            const j = Math.floor(proximoAleatorio() * (i + 1));
            [palavras[i], palavras[j]] = [palavras[j], palavras[i]];
        }

        return palavras;
    }, [gabaritoDica]);

    // Seletor de categoria (só aparece 1x por dia, mesmo padrão de
    // treinoIA.jsx/Perguntas.jsx) - obrigatório escolher ao menos 1
    // categoria (pode escolher várias).
    const [mostrarSeletor, setMostrarSeletor] = useState(false);
    const [categorias, setCategorias] = useState([]);
    const [categoriasSelecionadas, setCategoriasSelecionadas] = useState([]);
    // true só quando a PRÓPRIA checagem "precisa escolher categoria" falha
    // (erro de rede) - nesse caso ainda não sabemos se o usuário precisa
    // escolher, então o botão de tentar de novo da tela de erro precisa
    // rechamar essa checagem, não fetchTexto() direto (que geraria sem
    // categoria nenhuma - bug real: falha nessa checagem caía
    // silenciosamente pra "sem categoria", puxando conteúdo de qualquer
    // categoria do usuário em vez de respeitar a escolhida).
    const [erroAoVerificarSeletor, setErroAoVerificarSeletor] = useState(false);

    const { gravando, audioBlob, audioUrl, erro: erroGravacao, iniciarGravacao, pararGravacao, limpar } = useAudioRecorder();

    useEffect(() => () => pararAudio(), []);

    const fetchTexto = (categoriaIds) => {
        setErroAoVerificarSeletor(false);
        setLoading(true);
        setError(null);
        setInsufficientContent(false);
        setAudioVazio(false);
        setTextoEncerrado(false);
        setModoTexto(false);
        setRespostaTexto("");
        setNaoSeiClicado(false);
        setTraducaoGabarito('');
        setFlipped(false);
        setCategoriaUsadaNome(null);
        setGabaritoDica('');
        setMostrarDicaPalavras(false);
        limpar();

        const query = categoriaIds?.length > 0 ? `?category_ids=${categoriaIds.join(',')}` : '';

        fetch(`${API_URL}/controller/TraducaoReversaController.php${query}`, {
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
                        setTextoNativo('');
                        setMotivoPremium("traducao_reversa_ia");
                        setIsPremiumModalOpen(true);
                        return;
                    }
                    if (data.limite_atingido) {
                        setLimitReached(true);
                        setTextoNativo('');
                        setMensagemLimite(data.message || null);
                        return;
                    }
                    if (data.conteudo_insuficiente) {
                        setInsufficientContent(true);
                        setFrasesCurtas(Boolean(data.frases_curtas));
                        setTextoNativo('');
                        return;
                    }
                    // correcao_indisponivel = falha técnica pontual da IA (ex:
                // resposta vazia da API) - data.message nesse caso é só
                // texto de debug em português, nunca mostra direto (quebraria
                // os outros 15 idiomas do app).
                setError(data.correcao_indisponivel ? t("correction_unavailable_retry") : (data.message || t("unexpected_error")));
                    setTextoNativo('');
                    return;
                }

                setId(data.id);
                setTextoNativo(data.texto);
                setIdiomaAlvo(data.idioma_alvo || '');
                setNumero(data.numero ?? null);
                setTotal(data.total ?? null);
                setCategoriaUsadaNome(data.categoria_usada_nome || null);
                setNivelIniciante(!!data.nivel_iniciante);
                setGabaritoDica(data.gabarito_dica || '');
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
    // padrão de treinoIA.jsx/Perguntas.jsx).
    function verificarSeletorCategoria() {
        setLoading(true);

        fetch(`${API_URL}/controller/TraducaoReversaController.php?action=precisa_escolher_categoria`, {
            headers: { "Authorization": "Bearer " + localStorage.getItem("token") }
        })
            .then(res => res.json())
            .then(data => {
                if (data.success && data.precisa_escolher) {
                    return fetch(`${API_URL}/controller/TraducaoReversaController.php?action=listar_categorias`, {
                        headers: { "Authorization": "Bearer " + localStorage.getItem("token") }
                    })
                        .then(res => res.json())
                        .then(catData => {
                            const lista = catData.categorias || [];
                            if (lista.length === 0) {
                                setInsufficientContent(true);
                                setLoading(false);
                                return;
                            }
                            setCategorias(lista);
                            setMostrarSeletor(true);
                            setLoading(false);
                        });
                }

                fetchTexto();
            })
            .catch(() => {
                // NUNCA cair pra fetchTexto() sem categoria aqui - ainda não
                // sabemos se o usuário precisa escolher uma, então gerar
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
    // backend) - cada texto gerado usa só 1 delas por vez (sorteada no
    // backend a cada chamada, nunca mistura frases de categorias diferentes
    // no mesmo texto - ver TraducaoReversaController::getUserPhrases), mas
    // entre um texto e outro a categoria usada varia. Mesmo limite do
    // backend - além dele o backend já ignora o excedente silenciosamente,
    // então trava aqui também pra não deixar o aluno achar que selecionou
    // mais do que realmente conta.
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
        fetchTexto(categoriasSelecionadas);
    }

    const handleSkip = async () => {
        try {
            const formData = new FormData();
            formData.append('action', 'skip');

            await fetch(`${API_URL}/controller/TraducaoReversaController.php`, {
                method: 'POST',
                headers: {
                    "Authorization": "Bearer " + localStorage.getItem("token")
                },
                body: formData
            });

            setResultado(null);
            fetchTexto(categoriasSelecionadas);
        } catch (err) {
            console.error(err);
        }
    };

    const handleNaoSei = async () => {
        try {
            pararAudio();
            setError(null);

            const formData = new FormData();
            formData.append('action', 'nao_sei');
            formData.append('id', id);

            const res = await fetch(`${API_URL}/controller/TraducaoReversaController.php`, {
                method: 'POST',
                headers: {
                    "Authorization": "Bearer " + localStorage.getItem("token")
                },
                body: formData
            });

            const data = await res.json();

            if (!data.success) {
                setError(t("unexpected_error"));
                return;
            }

            setTraducaoGabarito(data.traducao_gabarito || '');
            setNaoSeiClicado(true);
            setFlipped(true);
        } catch (err) {
            console.error(err);
            setError(t("server_connection_error"));
        }
    };

    async function enviarResposta() {
        if (!audioBlob) return;

        setEnviando(true);
        setError(null);

        try {
            const formData = new FormData();
            formData.append('id', id);
            formData.append('audio', audioBlob, 'audio.webm');

            const res = await fetch(`${API_URL}/controller/TraducaoReversaController.php`, {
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
                    setTextoEncerrado(true);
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
            formData.append('id', id);
            formData.append('resposta', respostaTexto);

            const res = await fetch(`${API_URL}/controller/TraducaoReversaController.php`, {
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
                    setTextoEncerrado(true);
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

    function proximoTexto() {
        setResultado(null);
        fetchTexto(categoriasSelecionadas);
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
                            <Languages className="w-6 h-6 text-[#4cb8c4]" />
                        </div>
                        <h1 className="text-lg font-semibold text-white mb-1">{t("category_selector_title")}</h1>
                        <p className="text-gray-400 text-sm max-w-xs">{t("category_selector_subtitle_traducao_reversa")}</p>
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

    if (error && !textoNativo) {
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
                        onClick={() => erroAoVerificarSeletor ? verificarSeletorCategoria() : fetchTexto(categoriasSelecionadas)}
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
                    onClick={() => navigate('/traducaoreversa/historico')}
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
                        <p className="text-[#4cb8c4] text-sm font-medium">{t("daily_limit_premium_hint_traducao")}</p>
                    </div>
                )}

                {/* Uma tela só, sem modal separado por cima - mesmo ajuste já
                    feito em treinoIA.jsx (ver comentário lá): o limitado via o
                    mesmo aviso duas vezes (um modal "Créditos esgotados" logo
                    de cara, e essa mesma tela por trás dele). Diferente de
                    treinoIA.jsx, aqui a cota do limitado
                    (LIMITE_DIARIO_LIMITADO) reseta todo dia, não é amostra
                    vitalícia única - por isso a mensagem de fallback é a
                    mesma genérica dos dois planos, só o texto real vindo do
                    backend (mensagemLimite) já deixa claro quantos textos
                    cada plano tem por dia. Pro limitado, o botão já vira
                    direto pra "assinar premium" (mais textos/dia); pro
                    premium, continua "Voltar". */}
                <div className="mt-8 flex flex-col gap-3 w-full max-w-xs">
                    {limiteVitalicio ? (
                        <button
                            onClick={() => {
                                setMotivoPremium("traducao_reversa_ia");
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
            {/* pb-40 (não pb-24) - precisa do mesmo respiro de Perguntas.jsx,
                que tem a mesma barra fixa de 2 botões embaixo (ver
                "pode_tentar_novamente" mais abaixo); com menos padding, um
                feedback longo da IA ficava cortado atrás dessa barra. */}
            <div className="flex-1 overflow-y-auto scrollbar-hide pb-40">
                <div className="relative mb-6 flex items-center justify-between">
                    <div
                        className="cursor-pointer"
                        onClick={() => navigate(-1)}
                    >
                        <i className="bi bi-arrow-left text-2xl text-white"></i>
                    </div>

                    <button
                        onClick={() => navigate('/traducaoreversa/historico')}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gray-800/50 backdrop-blur-sm border border-gray-700 text-gray-300 text-xs hover:bg-gray-700/50 transition-colors"
                    >
                        <History className="w-3.5 h-3.5" />
                        {t("view_history")}
                    </button>
                </div>

                <h1 className="flex items-center justify-center gap-2 text-lg font-semibold text-white text-center mb-1">
                    <Languages className="w-5 h-5 text-purple-400" />
                    {t("traducao_reversa_training")}
                </h1>
                <p className="text-gray-400 text-xs text-center mb-2 px-4">
                    {t("traducao_reversa_training_desc")}
                </p>

                {/* Categoria que de fato gerou esse texto (só vem preenchida
                    quando dá pra apontar 1 única - ver comentário no backend em
                    TraducaoReversaController::$categoriaUsadaId). max-w-[80%] +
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

                {!resultado &&
                    <div>
                        {idiomaAlvo && (
                            <p className="text-center text-gray-400 text-xs mt-4 mb-2">
                                {t("translate_prompt_instruction", { idioma: idiomaAlvo })}
                            </p>
                        )}

                        {nivelIniciante && palavrasDica.length >= 3 && (
                            <div className="flex flex-col items-center mb-3 gap-1.5">
                                <button
                                    type="button"
                                    onClick={() => setMostrarDicaPalavras(prev => !prev)}
                                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs transition-colors ${
                                        mostrarDicaPalavras
                                            ? "bg-[#4cb8c4]/10 border-[#4cb8c4]/30 text-[#4cb8c4]"
                                            : "bg-gray-800/50 border-gray-700 text-gray-400 hover:bg-gray-700/50"
                                    }`}
                                >
                                    <Lightbulb className="w-3.5 h-3.5" />
                                    {t("hint_button")}
                                </button>
                                {mostrarDicaPalavras && (
                                    <div className="flex flex-wrap justify-center gap-1.5 max-h-20 overflow-y-auto overscroll-contain scrollbar-hide">
                                        {palavrasDica.map((palavra, i) => (
                                            <span
                                                key={i}
                                                className="shrink-0 px-3 py-1 rounded-full bg-gray-800/50 border border-gray-700 text-gray-300 text-sm"
                                            >
                                                {palavra}
                                            </span>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* card-cresce-com-texto (ver index.css) - texto/gabarito gerado por IA
                            tem tamanho variável; o card cresce de verdade com o texto (sem
                            scroll, sem cortar) em vez da altura fixa do card de flip padrão.
                            Classe extra isolada - não afeta Flashcards/Digitar Texto/Emparelhar. */}
                        <div className="perspective flex justify-center">
                            <div className="flashcard w-full min-h-[260px]">
                                <div
                                    className={`card card-cresce-com-texto w-full h-full ${flipped ? "flip" : ""}`}
                                    // Só pode virar o card manualmente DEPOIS do "Não sei" - antes disso o
                                    // verso mostra o gabarito, que não pode ser espiado antes de responder
                                    // (viraria cópia). Depois de desistir, liberado pra ir e voltar olhar o
                                    // texto nativo de novo.
                                    onClick={naoSeiClicado ? () => setFlipped(!flipped) : undefined}
                                    style={naoSeiClicado ? { cursor: "pointer" } : undefined}
                                >
                                    <div className="card-front rounded-2xl border border-gray-700 bg-gradient-to-br from-[#233245] to-[#0d1425] px-6 py-5 shadow-md flex flex-col items-center gap-2">
                                        <div className="flex items-center justify-between w-full shrink-0">
                                            <div className="w-10 h-10 rounded-full bg-purple-400/10 border border-purple-400/30 flex items-center justify-center">
                                                <Languages className="w-5 h-5 text-purple-400" />
                                            </div>
                                            {numero && total && (
                                                <span className="text-xs text-gray-400 font-medium px-2.5 py-1 rounded-full bg-gray-800/60 border border-gray-700">
                                                    {t("text_counter", { numero, total })}
                                                </span>
                                            )}
                                        </div>

                                        <div className="flex-1 w-full flex items-center">
                                            <p className="text-lg [@media(max-height:700px)]:text-base text-white leading-relaxed text-center w-full">
                                                {textoNativo}
                                            </p>
                                        </div>
                                    </div>

                                    <div className="card-back rounded-2xl border border-purple-400/30 bg-gradient-to-br from-[#0d1425] to-[#233245] px-6 py-5 shadow-md flex flex-col items-center gap-2">
                                        <p className="text-purple-400 text-xs uppercase tracking-wide font-semibold shrink-0">{t("suggested_translation_label")}</p>
                                        <div className="flex-1 w-full flex items-center">
                                            <p className="text-lg [@media(max-height:700px)]:text-base text-white leading-relaxed text-center w-full">
                                                {traducaoGabarito}
                                            </p>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="flex justify-center gap-2 mt-3">
                            {/* Só no verso (idioma que o aluno está aprendendo, traducaoGabarito,
                                só existe depois do "Não sei" + card virado) - pedido do usuário:
                                texto NATIVO nunca tem botão de ouvir nos treinos de IA (o texto
                                gerado passa fácil de 200 caracteres no intermediário/avançado, e
                                o fallback de voz padrão - API não-oficial do Google - rejeita
                                qualquer texto acima disso, falhando em silêncio). Antes era o
                                oposto (só na frente, nativo, forçando voz padrão sempre). */}
                            {naoSeiClicado && flipped && (
                                <button
                                    disabled={buscandoAudio}
                                    onClick={() => {
                                        if (tocandoOuvir) {
                                            pararAudio();
                                            setTocandoOuvir(false);
                                            return;
                                        }
                                        setBuscandoAudio(true);
                                        playAudio(traducaoGabarito, user, true, user?.learning_language, false, false, () => {
                                            setBuscandoAudio(false);
                                            setTocandoOuvir(true);
                                        }, "vozNaturalIa")
                                            .finally(() => {
                                                setBuscandoAudio(false);
                                                setTocandoOuvir(false);
                                            });
                                    }}
                                    className="shrink-0 inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-purple-400/10 border border-purple-400/30 text-purple-400 text-xs hover:bg-purple-400/20 transition-colors disabled:opacity-70"
                                >
                                    {buscandoAudio ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : tocandoOuvir ? <Square className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                                    {buscandoAudio ? t("generating_audio") : tocandoOuvir ? t("stop") : t("listen")}
                                </button>
                            )}

                            {!naoSeiClicado &&
                                <button
                                    type="button"
                                    onClick={handleNaoSei}
                                    className="shrink-0 inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-red-500/10 border border-red-500/30 text-red-400 text-xs hover:bg-red-500/20 transition-colors"
                                >
                                    {t("dont_know_button")}
                                </button>
                            }
                        </div>

                        {naoSeiClicado &&
                            <p className="text-center text-gray-500 text-xs mt-2">{t("tap_card_to_flip")}</p>
                        }

                        {naoSeiClicado && user?.plano === 3 &&
                            <p className="text-center text-[#4cb8c4] text-xs mt-1">{t("longer_text_premium_hint")}</p>
                        }

                        {naoSeiClicado &&
                            <p className="text-center text-gray-400 text-xs mt-10">{t("next_question")} ↓</p>
                        }

                        <div className={`mt-10 flex flex-col items-center gap-4 ${naoSeiClicado ? "hidden" : ""}`}>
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

                            {!modoTexto && audioUrl && !gravando && !textoEncerrado && (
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

                            {modoTexto && !textoEncerrado && (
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

                            {textoEncerrado && (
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
                            <p className="text-gray-500 text-xs mb-1 uppercase tracking-wide">{t("original_text_label")}</p>
                            <p className="text-white leading-relaxed">{textoNativo}</p>
                        </div>

                        <div className="bg-gray-800/50 backdrop-blur-sm border border-gray-700 rounded-xl p-4">
                            <p className="text-gray-500 text-xs mb-1 uppercase tracking-wide">{t("your_translation_label")}</p>
                            <p className="text-white italic">"{resultado.resposta}"</p>
                        </div>

                        <div className="rounded-xl border border-gray-700 bg-gradient-to-br from-[#233245] to-[#0d1425] p-4">
                            <p className="text-[#4cb8c4] text-xs mb-1 uppercase tracking-wide font-semibold">{t("feedback_label")}</p>
                            <p className="text-white leading-relaxed">{resultado.feedback}</p>
                        </div>

                        {!resultado.pode_tentar_novamente &&
                            <div className="rounded-xl border border-purple-400/30 bg-purple-400/10 p-4">
                                <p className="text-purple-400 text-xs mb-1 uppercase tracking-wide font-semibold">{t("suggested_translation_label")}</p>
                                <p className="text-white leading-relaxed">{resultado.traducao_gabarito}</p>
                            </div>
                        }
                    </div>
                }
            </div>

            {!resultado && !naoSeiClicado &&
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

            {naoSeiClicado &&
                <div className="fixed bottom-0 left-0 w-full px-6 py-4 text-center bg-gradient-to-t from-gray-900 via-gray-900/95 to-transparent">
                    <button
                        onClick={proximoTexto}
                        className="px-6 py-3 w-full rounded-full bg-[#4cb8c4] hover:bg-[#3da5b0] text-white font-medium transition-colors">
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
                        onClick={handleSkip}
                        className="px-6 py-3 w-full rounded-full bg-gray-800/50 backdrop-blur-sm border border-gray-700 text-white flex items-center justify-center gap-2 hover:bg-gray-700/50 transition-colors">
                        <SkipForward className="w-4 h-4" />
                        {t("next_question")}
                    </button>
                </div>
            }

            {resultado && !resultado.pode_tentar_novamente &&
                <div className="fixed bottom-0 left-0 w-full px-6 py-4 text-center bg-gradient-to-t from-gray-900 via-gray-900/95 to-transparent">
                    <button
                        onClick={proximoTexto}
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
        </div>
    )
}
