import { useParams, useNavigate } from "react-router-dom";
import { useState, useEffect, useMemo } from "react";
import { playAudio, pararAudio, preloadAudio } from "../utils/audioPlayer";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "react-i18next";
import { Gauge, Volume, Loader2 } from "lucide-react";
import ModalVelocidadeTreino from "../components/ModalVelocidadeTreino";
import imgChapeuFormatura from "../assets/img/chapeu_formatura.png"

// Heterônimos do inglês (ex: "live" verbo /lɪv/ "eu moro" x "live" adjetivo
// /laɪv/ "ao vivo") não são mais resolvidos aqui com um truque de grafia -
// ver api/GoogleTts.php::HETERONIMOS_IPA, que agora usa o fonema IPA de
// verdade via SSML <phoneme> (Google Cloud TTS suporta, a OpenAI não
// suportava). Essa função só tira pontuação das BORDAS de cada palavra
// (preserva hífen/apóstrofo internos de palavras compostas) antes de mandar
// pro TTS - maximiza o reaproveitamento do cache global de áudio (ver
// api/GoogleTts.php, hash = md5(texto+idioma+voz), compartilhado entre
// TODOS os usuários) entre frases diferentes que tenham a mesma palavra com
// pontuação de borda diferente (ex: "Cześć," vs "Cześć?" vs "Cześć" viram a
// mesma chamada/cache).
function normalizarPalavraParaAudio(texto) {
    const normalizado = texto.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    return normalizado || texto;
}

export default function TreinoPalavras() {
    const { t } = useTranslation();
    const { id, mode } = useParams();
    const navigate = useNavigate();
    const { user } = useAuth();
    const API_URL = import.meta.env.VITE_API_URL;

    const [frases, setFrases] = useState([]);
    const [index, setIndex] = useState(0);
    const [loading, setLoading] = useState(true);
    const [velocidadeModalAberto, setVelocidadeModalAberto] = useState(false);
    const [buscandoAudio, setBuscandoAudio] = useState(false);

    // Quantas palavras, na ordem certa, já foram capturadas pra essa frase -
    // como a mecânica é estritamente sequencial (só avança clicando a
    // próxima palavra certa), o conjunto de palavras já capturadas é sempre
    // {0, ..., proximoEsperado-1}. Não precisa de nenhum estado extra pra
    // rastrear "quais já saíram do banco".
    const [proximoEsperado, setProximoEsperado] = useState(0);
    // indiceOriginal da última palavra clicada errada - só pro flash visual
    // momentâneo, volta pra null sozinho.
    const [erroId, setErroId] = useState(null);
    // indiceOriginal da palavra que acabou de ser clicada CERTA - flash
    // verde momentâneo confirmando visualmente qual palavra foi validada
    // antes dela sumir do banco e subir pra área de resposta.
    const [acertoId, setAcertoId] = useState(null);
    // Card vira (nativo <-> traduzido) só depois de acertar todas as
    // palavras - antes disso o card sempre mostra o idioma nativo (contexto
    // da frase a montar).
    const [cardVirado, setCardVirado] = useState(false);

    useEffect(() => () => pararAudio(), []);

    useEffect(() => {
        setLoading(true);

        fetch(`${API_URL}/controller/frases.php`, {
            method: "POST",
            headers: {
                "Authorization": "Bearer " + localStorage.getItem("token"),
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                action: mode,
                category_id: id,
            })
        })
            .then(res => res.json())
            .then(data => {
                setFrases(data || []);
            })
            .catch(() => {
                setFrases([]);
            })
            .finally(() => {
                setLoading(false);
            });
    }, [id, mode]);

    useEffect(() => {
        setProximoEsperado(0);
        setErroId(null);
        setAcertoId(null);
        setCardVirado(false);
    }, [index]);

    const tokens = useMemo(() => {
        const texto = frases[index]?.texto_traduzido || "";
        return texto.split(/\s+/).filter(Boolean);
    }, [index, frases]);

    // Mesmas palavras de `tokens`, com o índice original preservado em cada
    // par e embaralhadas - mesmo algoritmo de seed determinístico (hash do
    // texto da frase) já usado na dica de DigitarTexto.jsx, só que aqui
    // embaralha o PAR {texto, indiceOriginal}, não só o texto, pra não
    // perder a posição correta de cada palavra depois do shuffle.
    const bancoPalavras = useMemo(() => {
        const pares = tokens.map((texto, indiceOriginal) => ({ texto, indiceOriginal }));
        const textoBase = frases[index]?.texto_traduzido || "";

        let seed = 0;
        for (let i = 0; i < textoBase.length; i++) {
            seed = (seed * 31 + textoBase.charCodeAt(i)) >>> 0;
        }

        function proximoAleatorio() {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            return seed / 4294967296;
        }

        for (let i = pares.length - 1; i > 0; i--) {
            const j = Math.floor(proximoAleatorio() * (i + 1));
            [pares[i], pares[j]] = [pares[j], pares[i]];
        }

        return pares;
    }, [tokens, frases, index]);

    const bancoRestante = bancoPalavras.filter(p => p.indiceOriginal >= proximoEsperado);
    const palavrasRespondidas = tokens.slice(0, proximoEsperado);
    const fraseCompleta = tokens.length > 0 && proximoEsperado === tokens.length;

    // Pré-carrega o áudio de cada palavra da frase ATUAL e da PRÓXIMA assim
    // que elas ficam conhecidas - sem isso, cada clique era uma chamada fria
    // à API de voz (medido: 1 a 3 segundos no Google Cloud TTS pra uma
    // palavra nunca pedida antes), perceptível demais pra uma mecânica de
    // "toque pra ouvir". A frase ATUAL começa a pré-carregar assim que
    // aparece na tela (ainda dá tempo até o primeiro clique); a PRÓXIMA
    // pré-carrega em segundo plano enquanto o usuário ainda está resolvendo
    // a atual (vários segundos de folga, várias palavras pra clicar) - na
    // prática, só a primeiríssima frase da sessão tende a sentir alguma
    // demora. Set (não array) evita pré-carregar a mesma palavra 2x numa
    // frase com repetição (ex: "o gato e o cão").
    useEffect(() => {
        if (!frases.length) return;

        const preloadarPalavras = (i) => {
            const texto = frases[i]?.texto_traduzido || "";
            const palavras = new Set(texto.split(/\s+/).filter(Boolean).map(normalizarPalavraParaAudio));
            palavras.forEach((palavra) => preloadAudio(palavra, user, null, false, "treinoPalavra"));
        };

        preloadarPalavras(index);
        preloadarPalavras(index + 1);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [frases, index]);

    // Pré-carrega a frase INTEIRA (não palavra por palavra) assim que ela
    // aparece na tela, com o mesmo contexto "verso" (cota normal) que o
    // autoplay de confirmação abaixo vai usar - sem isso, completar o banco
    // de palavras disparava a MESMA latência fria de 1-3s do Google TTS,
    // só que numa frase inteira (perceptível, usuário reclamou). Só a frase
    // ATUAL (não a próxima) - a próxima só é pré-carregada se o usuário
    // realmente chegar nela (troca de index dispara esse efeito de novo),
    // pra não gastar cota de quem usa "Pular" sem nunca ouvir a confirmação.
    useEffect(() => {
        const texto = frases[index]?.texto_traduzido;
        if (!texto) return;
        preloadAudio(texto, user, null, false, "verso");
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [frases, index]);

    // Frase sem palavra alguma (texto_traduzido vazio/só espaços, dado
    // ruim) - sem clique possível pra decidir nada, nunca avançaria sozinha.
    // Esse caso continua pulando automático (nada pro usuário decidir aqui,
    // diferente da conclusão normal abaixo, que agora é sempre manual).
    useEffect(() => {
        if (!frases.length || tokens.length > 0) return;

        if (index === frases.length - 1) {
            navigate(`/digitartexto/${id}/learn`);
        } else {
            setIndex(prev => prev + 1);
        }
    }, [tokens.length, index, frases.length, id, navigate]);

    // Toca a frase completa como confirmação assim que o usuário acerta a
    // última palavra - só uma vez por frase (dispara quando fraseCompleta
    // passa de false pra true, não de novo em re-renders seguintes
    // enquanto ela continua true). Se o usuário clicar numa palavra
    // avulsa logo em seguida (pra ouvir de novo), esse clique cancela essa
    // reprodução - mesmo comportamento de "o clique mais recente sempre
    // vence" usado em todo o app (ver cancelarAudioAtual em
    // audioPlayer.js), não é um bug, é consistente com o resto do app.
    useEffect(() => {
        if (!fraseCompleta) return;
        setCardVirado(true);
        playAudio(frases[index].texto_traduzido, user, false, null, false, false, null, "verso");
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fraseCompleta]);

    function handleClickPalavra(par) {
        if (erroId !== null || acertoId !== null) return;

        // Voz natural só pra quem está aprendendo inglês/espanhol (regra
        // global, ver vozNaturalDisponivelParaIdioma em audioPlayer.js) -
        // qualquer outro idioma cai na voz padrão automaticamente, sem
        // precisar de nada especial aqui.
        playAudio(normalizarPalavraParaAudio(par.texto), user, false, null, false, false, null, "treinoPalavra");

        if (par.indiceOriginal === proximoEsperado) {
            // Segura a palavra no banco mais um instante, com o flash
            // verde, antes de mover pra área de resposta - avançar na hora
            // (sem esse atraso) fazia a palavra sumir no mesmo frame do
            // clique, sem nenhuma confirmação visual de qual palavra tinha
            // sido validada.
            setAcertoId(par.indiceOriginal);
            setTimeout(() => {
                setAcertoId(null);
                setProximoEsperado(prev => prev + 1);
            }, 300);
        } else {
            setErroId(par.indiceOriginal);
            setTimeout(() => setErroId(null), 400);
        }
    }

    // Avanço SEMPRE manual (botão "Próximo") - antes avançava sozinho
    // depois de tocar a frase completa automaticamente, mas isso cortava o
    // áudio da ÚLTIMA palavra clicada (a troca de faixa cancelava a
    // reprodução em andamento) e tirava do usuário a decisão de quando sair
    // da tela. Sem reprodução automática de frase completa aqui.
    function handleProximo() {
        pararAudio();

        if (index === frases.length - 1) {
            navigate(`/digitartexto/${id}/learn`);
        } else {
            setIndex(prev => prev + 1);
        }
    }

    if (loading) {
        return (
            <div className="flex h-screen items-center justify-center from-gray-900 to-gray-800 bg-gradient-to-br">
                <img
                    src={imgChapeuFormatura}
                    alt={t("loading")}
                    className="w-28 animate-pulse"
                />
            </div>
        );
    }

    if (!frases.length) {
        navigate(`/home`);
        return null;
    }

    const progressBarVisible = frases.length ? (index / frases.length) * 100 : 0;

    return (
        <div className="relative min-h-screen flex flex-col from-gray-900 to-gray-800 bg-gradient-to-br px-6 pb-24 pt-3">

            <div className="relative text-left mb-4 text-white">
                <div className="cursor-pointer" onClick={() => navigate(-1)}>
                    <i className="bi bi-arrow-left text-2xl"></i>
                </div>
                <button
                    type="button"
                    onClick={() => setVelocidadeModalAberto(true)}
                    className="absolute right-0 top-0 text-white"
                >
                    <Gauge className="w-5 h-5" />
                </button>
            </div>

            <ModalVelocidadeTreino aberto={velocidadeModalAberto} aoFechar={() => setVelocidadeModalAberto(false)} />

            <div className="top-0 left-0 w-full h-2 bg-slate-200 overflow-hidden mb-6">
                <div
                    className="h-full bg-[#4cb8c4] transition-all duration-300"
                    style={{ width: `${progressBarVisible}%` }}
                />
            </div>

            <div className="flex justify-end mb-2 min-h-[1.25rem]">
                {!fraseCompleta && (
                    <button
                        type="button"
                        onClick={handleProximo}
                        className="text-gray-400 text-xs underline"
                    >
                        {t("skip_word_bank")}
                    </button>
                )}
            </div>

            <p className="text-gray-300 text-sm text-center mb-4">
                {t("word_bank_instruction")}
            </p>

            {/* Mesmo mecanismo de flip 3D usado em Perguntas.jsx/TraducaoReversa.jsx
                (ver .card-cresce-com-texto em index.css - cresce com o texto, sem
                altura fixa). Só vira depois de completar o banco de palavras. */}
            <div className="perspective flex justify-center">
                <div className="flashcard w-full">
                    <div
                        onClick={() => {
                            if (fraseCompleta) setCardVirado(prev => !prev);
                        }}
                        className={`card card-cresce-com-texto w-full h-full ${cardVirado ? "flip" : ""} ${fraseCompleta ? "cursor-pointer" : ""}`}
                    >
                        <div
                            className="card-front rounded-xl p-5"
                            style={{ background: "linear-gradient(135deg, #233245, #0d1425)" }}
                        >
                            <p className="text-white text-lg text-center">
                                {frases[index]?.texto_nativo}
                            </p>
                        </div>
                        <div
                            className="card-back rounded-xl p-5"
                            style={{ background: "linear-gradient(135deg, #0d1425, #233245)" }}
                        >
                            <p className="text-white text-lg text-center">
                                {frases[index]?.texto_traduzido}
                            </p>
                        </div>
                    </div>
                </div>
            </div>
            <div className="h-4 flex items-center justify-center mt-2 mb-6">
                {fraseCompleta && (
                    <p className="text-center text-gray-500 text-xs">{t("tap_card_to_flip")}</p>
                )}
            </div>

            <div className="h-9 flex items-center justify-center mb-6">
                {fraseCompleta && (
                    <button
                        type="button"
                        disabled={buscandoAudio}
                        onClick={(e) => {
                            e.preventDefault();
                            setBuscandoAudio(true);
                            playAudio(frases[index].texto_traduzido, user, false, null, false, false, () => setBuscandoAudio(false), "verso")
                                .finally(() => setBuscandoAudio(false));
                        }}
                        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#4cb8c4]/10 border border-[#4cb8c4]/30 text-[#4cb8c4] text-xs hover:bg-[#4cb8c4]/20 transition-colors disabled:opacity-70"
                    >
                        {buscandoAudio ? <Loader2 className="w-4 h-4 animate-spin" /> : <Volume className="w-4 h-4" />}
                        {buscandoAudio ? t("generating_audio") : t("listen")}
                    </button>
                )}
            </div>

            <div className="flex flex-wrap justify-center gap-1.5 min-h-[2.5rem] mb-6">
                {palavrasRespondidas.map((palavra, i) => (
                    <button
                        key={i}
                        type="button"
                        onClick={() => {
                            playAudio(normalizarPalavraParaAudio(palavra), user, false, null, false, false, null, "treinoPalavra");
                        }}
                        className="px-3 py-1.5 rounded-full bg-[#4cb8c4]/20 border border-[#4cb8c4]/50 text-[#8fdce6] text-sm hover:bg-[#4cb8c4]/30 transition-colors"
                    >
                        {palavra}
                    </button>
                ))}
            </div>

            <div className="flex flex-wrap justify-center gap-1.5">
                {bancoRestante.map((par) => (
                    <button
                        key={par.indiceOriginal}
                        type="button"
                        onClick={() => handleClickPalavra(par)}
                        className={`px-3 py-1.5 rounded-full border text-sm transition-all ${
                            acertoId === par.indiceOriginal
                                ? "bg-[#469118] border-[#469118] text-white scale-110"
                                : erroId === par.indiceOriginal
                                    ? "bg-[#861616] border-[#861616] text-white"
                                    : "bg-gray-800/50 border-gray-700 text-gray-300 hover:bg-gray-700/60"
                        }`}
                    >
                        {par.texto}
                    </button>
                ))}
            </div>

            {fraseCompleta && (
                <div className="absolute bottom-6 left-6 right-6">
                    <button
                        type="button"
                        onClick={handleProximo}
                        className="w-full px-6 py-3 rounded-full bg-[#4cb8c4] hover:bg-[#3da5b0] text-white font-medium text-[16px] transition-colors"
                    >
                        {t("next")}
                    </button>
                </div>
            )}

        </div>
    );
}
