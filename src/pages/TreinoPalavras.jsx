import { useParams, useNavigate } from "react-router-dom";
import { useState, useEffect, useMemo, useRef } from "react";
import { playAudio, pararAudio } from "../utils/audioPlayer";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "react-i18next";
import { Gauge } from "lucide-react";
import ModalVelocidadeTreino from "../components/ModalVelocidadeTreino";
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
    const [velocidadeModalAberto, setVelocidadeModalAberto] = useState(false);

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
    // verde momentâneo (mesma ideia do erro, cor inversa) confirmando
    // visualmente qual palavra foi validada antes dela sumir do banco e
    // subir pra área de resposta - sem isso a palavra certa desaparecia na
    // hora, sem nenhuma confirmação visual de que o clique foi "naquela"
    // palavra específica.
    const [acertoId, setAcertoId] = useState(null);
    // Índice (na frase NATIVA, não na banco) da palavra a destacar a cada
    // clique - não existe mapeamento palavra-por-palavra de verdade entre
    // os dois idiomas (ordem/quantidade de palavras diferem), então usa a
    // mesma posição (indiceOriginal) da palavra clicada no banco. Pedido
    // explícito do usuário: destacar a PALAVRA em si na frase de cima, não
    // a caixa inteira.
    const [palavraNativaDestacada, setPalavraNativaDestacada] = useState(null);
    const destaqueTimeoutRef = useRef(null);

    function destacarPalavraNativa(indice) {
        setPalavraNativaDestacada(indice);
        if (destaqueTimeoutRef.current) clearTimeout(destaqueTimeoutRef.current);
        destaqueTimeoutRef.current = setTimeout(() => setPalavraNativaDestacada(null), 350);
    }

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
        setPalavraNativaDestacada(null);
        if (destaqueTimeoutRef.current) clearTimeout(destaqueTimeoutRef.current);
    }, [index]);

    const tokens = useMemo(() => {
        const texto = frases[index]?.texto_traduzido || "";
        return texto.split(/\s+/).filter(Boolean);
    }, [index, frases]);

    const tokensNativo = useMemo(() => {
        const texto = frases[index]?.texto_nativo || "";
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

    function handleClickPalavra(par) {
        if (erroId !== null || acertoId !== null) return;

        destacarPalavraNativa(par.indiceOriginal);

        // forcarVozPadrao=true: testado direto na API - a voz natural
        // (OpenAI tts-1-hd) às vezes erra feio uma palavra ISOLADA e curta
        // (sem contexto de frase pra se guiar), chegando a pronunciar outra
        // coisa completamente diferente (confirmado transcrevendo o áudio
        // de volta com Whisper - "kosztuje" saiu como frases aleatórias em
        // várias vozes). A voz padrão (Google) é mais confiável nesse caso
        // específico de palavra avulsa - prioriza correção de pronúncia
        // sobre naturalidade aqui.
        playAudio(normalizarPalavraParaAudio(par.texto), user, false, null, true, false, null, "treinoPalavra");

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

            <p className="text-gray-300 text-sm text-center mb-4">
                {t("word_bank_instruction")}
            </p>

            <div
                className="rounded-xl p-5 mb-6"
                style={{ background: "linear-gradient(135deg, #233245, #0d1425)" }}
            >
                <p className="text-white text-lg text-center">
                    {tokensNativo.map((palavra, i) => (
                        <span
                            key={i}
                            className={`transition-colors duration-150 rounded px-0.5 ${
                                palavraNativaDestacada === i ? "bg-[#4cb8c4]/40 text-[#8fdce6]" : ""
                            }`}
                        >
                            {palavra}
                            {i < tokensNativo.length - 1 ? " " : ""}
                        </span>
                    ))}
                </p>
            </div>

            <div className="flex flex-wrap justify-center gap-1.5 min-h-[2.5rem] mb-6">
                {palavrasRespondidas.map((palavra, i) => (
                    <button
                        key={i}
                        type="button"
                        onClick={() => {
                            destacarPalavraNativa(i);
                            playAudio(normalizarPalavraParaAudio(palavra), user, false, null, true, false, null, "treinoPalavra");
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
