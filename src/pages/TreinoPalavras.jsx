import { useParams, useNavigate } from "react-router-dom";
import { useState, useEffect, useMemo } from "react";
import { playAudio, pararAudio } from "../utils/audioPlayer";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "react-i18next";
import imgChapeuFormatura from "../assets/img/chapeu_formatura.png"

// Tira pontuação só das BORDAS de cada palavra (preserva hífen/apóstrofo
// internos de palavras compostas) antes de mandar pro TTS - maximiza o
// reaproveitamento do cache global de áudio (ver api/OpenAiTts.php, hash =
// md5(texto+idioma+voz), compartilhado entre TODOS os usuários) entre frases
// diferentes que tenham a mesma palavra com pontuação de borda diferente
// (ex: "Cześć," vs "Cześć?" vs "Cześć" viram a mesma chamada/cache).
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

    // Quantas palavras, na ordem certa, já foram capturadas pra essa frase -
    // como a mecânica é estritamente sequencial (só avança clicando a
    // próxima palavra certa), o conjunto de palavras já capturadas é sempre
    // {0, ..., proximoEsperado-1}. Não precisa de nenhum estado extra pra
    // rastrear "quais já saíram do banco".
    const [proximoEsperado, setProximoEsperado] = useState(0);
    // indiceOriginal da última palavra clicada errada - só pro flash visual
    // momentâneo, volta pra null sozinho.
    const [erroId, setErroId] = useState(null);
    // true durante a pausa + áudio de confirmação da frase completa - trava
    // novos cliques pra não começar a próxima frase com cliques "vazando" da
    // frase anterior.
    const [confirmando, setConfirmando] = useState(false);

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
        setConfirmando(false);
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

    // Frase sem palavra alguma (texto_traduzido vazio/só espaços, dado
    // ruim) - sem clique possível, nunca avançaria sozinha. Pula direto pra
    // próxima (ou termina o fluxo, se for a última).
    useEffect(() => {
        if (!frases.length || tokens.length > 0) return;

        if (index === frases.length - 1) {
            navigate(`/digitartexto/${id}/learn`);
        } else {
            setIndex(prev => prev + 1);
        }
    }, [tokens.length, index, frases.length, id, navigate]);

    // Frase completa (todas as palavras capturadas na ordem certa) - pausa
    // breve, toca a frase inteira como confirmação (cota NORMAL aqui, sem
    // isenção - só 1x por frase, mesmo custo de "ouvir frase" em qualquer
    // outra tela) e avança.
    useEffect(() => {
        if (!frases.length || proximoEsperado === 0 || proximoEsperado !== tokens.length) return;

        let cancelado = false;
        setConfirmando(true);

        (async () => {
            await new Promise(r => setTimeout(r, 450));
            if (cancelado) return;

            await playAudio(frases[index].texto_traduzido, user, false, null, false, false, null, "verso");
            if (cancelado) return;

            if (index === frases.length - 1) {
                navigate(`/digitartexto/${id}/learn`);
            } else {
                setIndex(prev => prev + 1);
            }
        })();

        return () => { cancelado = true; };
    }, [proximoEsperado, tokens.length, frases.length, index, id, navigate, user]);

    function handleClickPalavra(par) {
        if (confirmando || erroId !== null) return;

        // lado="treinoPalavra": nunca gasta nem bloqueia a cota de voz
        // natural, em qualquer plano com acesso a ela (ver audioPlayer.js +
        // controller/tts.php) - decisão explícita do usuário, já que um
        // clique por palavra gera muito mais chamadas do que tocar a frase
        // inteira.
        playAudio(normalizarPalavraParaAudio(par.texto), user, false, null, false, false, null, "treinoPalavra");

        if (par.indiceOriginal === proximoEsperado) {
            setProximoEsperado(prev => prev + 1);
        } else {
            setErroId(par.indiceOriginal);
            setTimeout(() => setErroId(null), 400);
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
        <div className="min-h-screen flex flex-col from-gray-900 to-gray-800 bg-gradient-to-br px-6 pb-8 pt-3">

            <div className="relative text-left mb-4 text-white">
                <div className="cursor-pointer" onClick={() => navigate(-1)}>
                    <i className="bi bi-arrow-left text-2xl"></i>
                </div>
            </div>

            <div className="top-0 left-0 w-full h-2 bg-slate-200 overflow-hidden mb-6">
                <div
                    className="h-full bg-[#4cb8c4] transition-all duration-300"
                    style={{ width: `${progressBarVisible}%` }}
                />
            </div>

            <p className="text-gray-300 text-sm text-center mb-4">
                {t("word_bank_instruction")}
            </p>

            <div className="rounded-xl p-5 mb-6" style={{ background: "linear-gradient(135deg, #233245, #0d1425)" }}>
                <p className="text-white text-lg text-center">
                    {frases[index]?.texto_nativo}
                </p>
            </div>

            <div className={`flex flex-wrap justify-center gap-1.5 min-h-[2.5rem] mb-6 transition-opacity ${confirmando ? "pointer-events-none opacity-60" : ""}`}>
                {palavrasRespondidas.map((palavra, i) => (
                    <button
                        key={i}
                        type="button"
                        onClick={() => playAudio(normalizarPalavraParaAudio(palavra), user, false, null, false, false, null, "treinoPalavra")}
                        className="px-3 py-1.5 rounded-full bg-[#4cb8c4]/20 border border-[#4cb8c4]/50 text-[#8fdce6] text-sm hover:bg-[#4cb8c4]/30 transition-colors"
                    >
                        {palavra}
                    </button>
                ))}
            </div>

            <div className={`flex flex-wrap justify-center gap-1.5 transition-opacity ${confirmando ? "pointer-events-none opacity-60" : ""}`}>
                {bancoRestante.map((par) => (
                    <button
                        key={par.indiceOriginal}
                        type="button"
                        onClick={() => handleClickPalavra(par)}
                        className={`px-3 py-1.5 rounded-full border text-sm transition-colors ${
                            erroId === par.indiceOriginal
                                ? "bg-[#861616] border-[#861616] text-white"
                                : "bg-gray-800/50 border-gray-700 text-gray-300 hover:bg-gray-700/60"
                        }`}
                    >
                        {par.texto}
                    </button>
                ))}
            </div>

        </div>
    );
}
