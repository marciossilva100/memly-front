import { dispatchPremiumLimitHit } from "../hooks/usePremiumLimitListener";
import { dispatchPrimeiroAudio } from "../hooks/useAudioSpeedHintListener";
import { fetchComTimeout } from "./fetchComTimeout";

// =========================
// 📐 REGRA DE NEGÓCIO: voz natural só em inglês e espanhol
// =========================
// Decisão explícita do usuário: a voz natural (OpenAI tts-1-hd) só é usada
// quando o idioma que o aluno está APRENDENDO é inglês ou espanhol - pra
// qualquer outro idioma, todo áudio nesse lado (qualquer treino: Flashcards,
// Digitar Texto, Emparelhar, Frases, Treino de Palavras, preview de
// tradução etc.) cai na voz padrão (Google).
//
// Motivo: confirmado testando direto na API - gerando a MESMA palavra/frase
// curta e isolada com várias vozes da OpenAI e transcrevendo cada áudio de
// volta com Whisper, em polonês 3 das 6 vozes erraram feio (pronunciaram
// uma palavra/frase completamente diferente da pedida, ex: "kosztuje",
// "Nazywam się"); em inglês, as mesmas vozes acertaram 100% das vezes. A
// causa provável é a menor representação de certos idiomas no treino do
// modelo. Inglês foi validado direto; espanhol entrou por decisão de
// produto (mesma categoria de idioma grande/bem representado).
//
// Único lugar de fora dessa regra: treinos de IA (Frase do Dia/Perguntas/
// Tradução Reversa, lado="vozNaturalIa"/"vozNaturalIaFraseDoDia") -
// continuam com voz natural pra QUALQUER idioma, decisão explícita do
// usuário (texto sempre gerado dentro de frase/pergunta completa, nunca
// palavra avulsa).
export const IDIOMAS_VOZ_NATURAL_DISPONIVEL = ["en", "es"];

const LADOS_SEM_RESTRICAO_DE_IDIOMA = ["vozNaturalIa", "vozNaturalIaFraseDoDia"];

export function vozNaturalDisponivelParaIdioma(user, lado = null) {
    if (LADOS_SEM_RESTRICAO_DE_IDIOMA.includes(lado)) return true;
    return IDIOMAS_VOZ_NATURAL_DISPONIVEL.includes(user?.learning_language);
}

let currentAudio = null;
let currentToken = 0;

// PWA no Android (relatado: "modo premium, treino do texto gerado por ia,
// não reproduz o áudio por completo" - cortava perto do fim de um áudio
// mais longo, ~13s, bem acima da duração típica) - sem isso, o navegador
// não tem como saber que aquele <audio> é uma reprodução de mídia "de
// verdade" merecendo proteção contra suspensão em segundo plano (tela
// apagando, otimização de bateria do Android) - áudios curtos terminam
// antes disso acontecer, os mais longos (perto do limite de caracteres)
// têm mais chance de serem pegos no meio. Registra a Media Session
// enquanto toca e limpa ao terminar; ausente com segurança (undefined)
// em navegadores sem suporte.
function marcarMediaSessionTocando() {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    try {
        navigator.mediaSession.metadata = new MediaMetadata({ title: "Zaldemy" });
        navigator.mediaSession.playbackState = "playing";
    } catch {
        // MediaMetadata pode não existir em navegadores mais antigos - o
        // playbackState sozinho (sem metadata) ainda ajuda, mas se nem o
        // construtor existir, só ignora e segue sem media session.
    }
}

function limparMediaSession() {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    navigator.mediaSession.playbackState = "none";
}

// Chave de localStorage por LADO DO CARTÃO (frente/verso) - não mais por
// tipo de voz (natural/padrão). Antes a velocidade dependia de qual VOZ
// terminava tocando (natural ou o fallback padrão/Google), o que confundia
// o usuário (o nome técnico da voz não diz nada sobre o conteúdo) e ficava
// inconsistente quando a voz natural falhava/cota acabava no meio da sessão
// e trocava de voz sem avisar. Agora é só isso: qual lado do cartão (idioma
// nativo = frente, idioma aprendendo = verso) está tocando, não importa qual
// voz termine sendo usada por trás. Precisa valer de forma ÚNICA e
// consistente em TODO o app - qualquer tela toca a mesma chave/valor.
const CHAVE_VELOCIDADE_LADO = {
    frente: "zaldemy_velocidade_card_frente",
    verso: "zaldemy_velocidade_card_verso",
    // Treinos de IA (Frase do Dia, Perguntas, Tradução Reversa) não usam
    // frente/verso - lá é sempre voz natural, configuração própria e
    // independente das duas acima (pedido explícito do usuário).
    vozNaturalIa: "zaldemy_velocidade_voz_natural_ia",
    // Frase do Dia usa um "lado" próprio (vozNaturalIaFraseDoDia) pra
    // controlar cota/contexto no backend (ver playAudio), mas a preferência
    // de VELOCIDADE é a mesma configuração única de voz natural acima - sem
    // essa entrada, o lookup caía em undefined e a Frase do Dia sempre
    // tocava a 1.0x, ignorando a velocidade salva em Configurações.
    vozNaturalIaFraseDoDia: "zaldemy_velocidade_voz_natural_ia",
    // Palavra isolada no banco de palavras (TreinoPalavras.jsx) - reaproveita
    // a MESMA preferência já configurada pro "verso" (mesmo conteúdo, idioma
    // que o usuário está aprendendo), não é uma configuração nova.
    treinoPalavra: "zaldemy_velocidade_card_verso",
};

// Única fonte de verdade pra "qual velocidade tocar esse áudio" - antes essa
// leitura estava duplicada nos dois ramos de playAudio (natural e padrão),
// cada um com sua própria cópia quase idêntica; relatado múltiplas vezes
// como "velocidade inconsistente/não bate com Configurações" entre telas,
// sempre porque uma das duas cópias tinha ficado defasada da outra depois
// de algum ajuste. Concentrando aqui, só existe UM lugar pra verificar/
// corrigir quando o comportamento de velocidade mudar de novo.
// velocidadeNormal (ex: acerto no jogo Chuva de Frases/Tiro Certeiro) sempre
// vence e força 1.0x, independente da preferência salva. `lado` precisa
// valer nos DOIS ramos de playAudio (natural e fallback padrão) - mesmo
// quando a voz natural falha/cota acaba e cai pro fallback no meio da
// sessão, o lado continua sendo a fonte de velocidade certa.
function velocidadePreferida(velocidadeNormal, lado) {
    if (velocidadeNormal) return 1.0;

    const valor = parseFloat(localStorage.getItem(CHAVE_VELOCIDADE_LADO[lado]));
    return Number.isFinite(valor) ? valor : 1.0;
}

// Alguns navegadores (relatado no Chrome/Android, mesma classe de quirk da
// Media Session acima) resetam playbackRate pra 1 sozinhos assim que o
// <audio> termina de carregar os metadados de uma blob URL recém-criada,
// mesmo já tendo sido setado antes do play() - reaplica em 'loadedmetadata'
// (dispara de novo antes de tocar) e 'playing' (dispara já tocando, rede
// mais lenta) pra garantir que a velocidade escolhida realmente "gruda",
// não só na tentativa inicial.
function aplicarVelocidade(audio, velocidadeNormal, lado) {
    const rate = velocidadePreferida(velocidadeNormal, lado);
    audio.playbackRate = rate;
    const reaplicar = () => { audio.playbackRate = rate; };
    audio.addEventListener("loadedmetadata", reaplicar);
    audio.addEventListener("playing", reaplicar);
}

// Depois que o modal premium por limite de áudio já apareceu uma vez, novas
// tentativas de reprodução caem direto pra voz padrão (free) em vez de
// interromper de novo com o modal. Guardado no localStorage (não só em
// memória) porque uma flag em memória reseta a cada recarregamento - no PWA
// do celular isso acontece toda vez que o app volta do segundo plano,
// fazendo o modal reaparecer repetidamente durante o mesmo treino.
// A chave inclui o user_id porque o localStorage é por dispositivo, não por
// conta - sem isso, um usuário novo testando no mesmo aparelho de uma conta
// que já viu o aviso nunca seria avisado na própria primeira vez.
function chaveAvisoLimiteAudio(user) {
    return `zaldemy_aviso_limite_audio_exibido_${user?.id ?? "anon"}`;
}

// Guarda em memória (além do localStorage) os avisos já disparados nesta
// mesma carga de página - checagem síncrona extra antes de mexer no
// localStorage, como reforço caso o dispositivo tenha algum atraso/
// inconsistência de leitura do localStorage entre chamadas quase
// simultâneas de playAudio (ex: autoplay ao virar o card + preload da
// próxima carta).
const avisosLimiteAudioDisparados = new Set();

// Pro premium o limite é DIÁRIO (reseta toda meia-noite), diferente do
// limitado (amostra vitalícia, avisada só uma vez na vida) - por isso essa
// chave guarda a DATA do último aviso, não um bool fixo: sem isso, o
// primeiro dia em que o premium bate o teto marcaria a chave "pra sempre" e
// ele nunca mais seria avisado nos próximos dias em que isso acontecer de
// novo.
function chaveAvisoLimiteAudioDiarioPremium(user) {
    return `zaldemy_aviso_limite_audio_diario_premium_${user?.id ?? "anon"}`;
}

// Mostra o aviso de limite (toast lateral) só uma vez por conta - chamado
// tanto de dentro de playAudio (limite descoberto NA hora, tentando tocar)
// quanto de sincronizarCotaNatural (limite já esgotado ANTES da sessão
// começar) - sem isso, quem abre o app com a cota já estourada nunca via
// nenhum aviso, o áudio simplesmente caía pra voz padrão em silêncio.
function avisarLimiteAudioSeNecessario(user) {
    if (user?.plano === 1) {
        const chave = chaveAvisoLimiteAudioDiarioPremium(user);
        const hoje = new Date().toISOString().slice(0, 10);
        const marcaHoje = `${chave}_${hoje}`;

        if (avisosLimiteAudioDisparados.has(marcaHoje) || localStorage.getItem(chave) === hoje) {
            return false;
        }
        avisosLimiteAudioDisparados.add(marcaHoje);
        localStorage.setItem(chave, hoje);
        dispatchPremiumLimitHit("audio_diario_premium");
        return true;
    }

    const chaveAviso = chaveAvisoLimiteAudio(user);
    if (avisosLimiteAudioDisparados.has(chaveAviso) || localStorage.getItem(chaveAviso)) {
        return false;
    }
    avisosLimiteAudioDisparados.add(chaveAviso);
    localStorage.setItem(chaveAviso, "1");
    dispatchPremiumLimitHit("audio");
    return true;
}

// Depois que o servidor confirma limite atingido (plano premium: diário;
// limitado: vitalício) pra uma frase, marca aqui pra TODAS as chamadas
// seguintes (preload E play, de qualquer frase) pularem a voz natural direto
// pra padrão - sem isso, uma frase que já tinha sido pré-carregada com
// sucesso ANTES do limite acabar continuava tocando em voz natural pra
// sempre (o cache de áudio, em memória ou do service worker, nunca era
// invalidado pelo limite de cota estourar depois). Guardado com a data (não
// só um bool) porque o limite do premium é diário - um valor de ontem não
// deve continuar bloqueando hoje; o do limitado é vitalício, mas como o
// backend sempre barra de novo, o pior caso é só 1 chamada extra por dia até
// essa marca ser renovada.
// Inclui o plano na chave (não só o user_id) - sem isso, a flag marcada
// enquanto limitado (amostra vitalícia esgotada) continuava bloqueando a
// voz natural mesmo depois de virar premium no mesmo dia, e limpar essa
// flag dependia de sincronizarCotaNatural rodar com sucesso (podia falhar
// silenciosamente por erro de rede/timeout, sem nunca corrigir sozinha).
// Com o plano na chave, upgrade/downgrade de plano automaticamente vira uma
// chave nova (nunca antes marcada), sem depender de nenhuma chamada de rede.
function chaveCotaNaturalEsgotada(user) {
    return `zaldemy_cota_natural_esgotada_${user?.id ?? "anon"}_${user?.plano ?? "0"}`;
}

function cotaNaturalEsgotada(user) {
    // Só pro limitado (cota vitalícia) - pro premium (cota diária, reseta
    // todo dia) essa trava local se mostrou frágil demais (podia ficar
    // marcada incorretamente e travar a voz natural sem nunca se corrigir
    // sozinha) - deixa o servidor ser a única fonte de verdade a cada
    // tentativa em vez de pré-bloquear no cliente.
    if (user?.plano !== 3) return false;

    const hoje = new Date().toISOString().slice(0, 10);
    return localStorage.getItem(chaveCotaNaturalEsgotada(user)) === hoje;
}

function marcarCotaNaturalEsgotada(user) {
    const hoje = new Date().toISOString().slice(0, 10);
    localStorage.setItem(chaveCotaNaturalEsgotada(user), hoje);
}

// Trava dura, só pro plano limitado (amostra grátis) - conta REPRODUÇÕES de
// voz natural de verdade, não gerações. O service worker cacheia o áudio
// natural por 1 ano (tts-cache-natural em src/sw.js) pra não gastar cota
// gerando de novo a mesma frase - mas isso também significa que repetir uma
// frase já ouvida nunca bate no backend outra vez, então o contador de cota
// do backend (que só vê gerações) nunca percebe replays infinitos da mesma
// frase pelo cache. Por isso essa trava vive aqui, na função que efetivamente
// toca o áudio (playAudio), contando local e independente de cache - é o
// único lugar por onde toda reprodução de voz natural realmente passa,
// não importa a tela que chamou.
const LIMITE_REPRODUCOES_NATURAL_LIMITADO = 10;

function chaveReproducoesNaturalLimitado(user) {
    return `zaldemy_reproducoes_natural_limitado_${user?.id ?? "anon"}`;
}

function limiteReproducoesLimitadoAtingido(user) {
    if (user?.plano !== 3) return false;
    const contagem = parseInt(localStorage.getItem(chaveReproducoesNaturalLimitado(user)) || "0", 10);
    return contagem >= LIMITE_REPRODUCOES_NATURAL_LIMITADO;
}

// Chamado só depois de uma reprodução de voz natural realmente acontecer
// (nunca em preload, que só busca sem tocar). Retorna true quando essa
// reprodução acabou de atingir o limite.
function registrarReproducaoNaturalLimitado(user) {
    if (user?.plano !== 3) return false;
    const chave = chaveReproducoesNaturalLimitado(user);
    const contagem = parseInt(localStorage.getItem(chave) || "0", 10) + 1;
    localStorage.setItem(chave, String(contagem));
    return contagem >= LIMITE_REPRODUCOES_NATURAL_LIMITADO;
}

// Confirma com o servidor se a cota de voz natural já está esgotada, ANTES
// de qualquer tentativa de tocar áudio - sem isso, se a primeira coisa que o
// usuário faz é repetir uma frase que o service worker já tem em cache (de
// uma sessão anterior, com a cota ainda livre na época), a resposta cacheada
// é servida direto pelo navegador sem passar pelo servidor, e o app nunca
// descobre que a cota acabou nesse meio tempo. Chamado uma vez ao carregar o
// usuário autenticado (ver AuthContext). Não gasta cota - só consulta.
export async function sincronizarCotaNatural(user) {
    if (!user || (user.plano !== 1 && user.plano !== 3)) return;

    const API_URL = import.meta.env.VITE_API_URL;

    try {
        const res = await fetchComTimeout(`${API_URL}/controller/tts.php?action=verificar_limite`, {
            headers: { "Authorization": "Bearer " + localStorage.getItem("token") }
        });
        const data = await res.json();

        if (data?.limite_atingido) {
            marcarCotaNaturalEsgotada(user);
            avisarLimiteAudioSeNecessario(user);
        } else {
            // O servidor confirma que a cota NÃO está mais esgotada (ex:
            // upgrade de limitado pra premium, que tem sua própria cota
            // diária) - sem limpar aqui, a flag marcada "hoje" enquanto
            // ainda limitado continuava bloqueando a voz natural pelo resto
            // do dia mesmo já premium.
            localStorage.removeItem(chaveCotaNaturalEsgotada(user));
        }
    } catch (error) {
        console.error('Erro ao sincronizar cota de voz natural:', error);
    }
}

// Sincroniza as duas preferências de velocidade salvas em Configurações pro
// localStorage - ANTES disso, as chaves (CHAVE_VELOCIDADE) só eram
// gravadas quando a própria tela de Configurações era aberta; se o usuário
// nunca tivesse passado por lá neste aparelho/sessão (troca de aparelho,
// storage limpo, reinstalação do PWA), toda reprodução caía no fallback
// 1.0x de velocidadePreferida() em vez da velocidade de verdade salva no
// servidor - reportado como "velocidade inconsistente entre telas". Chamado
// uma vez ao autenticar (ver AuthContext), mesmo padrão de
// sincronizarCotaNatural acima.
export async function sincronizarVelocidadesAudio(user) {
    if (!user) return;

    const API_URL = import.meta.env.VITE_API_URL;

    try {
        const res = await fetchComTimeout(`${API_URL}/controller/configuracoes.php`, {
            method: 'POST',
            headers: {
                "Content-Type": "application/json",
                "Authorization": "Bearer " + localStorage.getItem("token")
            },
            body: JSON.stringify({ action: 'obter' })
        });
        const data = await res.json();

        if (data?.success) {
            localStorage.setItem(CHAVE_VELOCIDADE_LADO.frente, String(data.velocidade_card_frente ?? 1.0));
            localStorage.setItem(CHAVE_VELOCIDADE_LADO.verso, String(data.velocidade_card_verso ?? 1.0));
            localStorage.setItem(CHAVE_VELOCIDADE_LADO.vozNaturalIa, String(data.velocidade_voz_natural_ia ?? 1.0));
        }
    } catch (error) {
        console.error('Erro ao sincronizar velocidade de áudio:', error);
    }
}

// Cancela o áudio em reprodução (se houver) e invalida qualquer chamada de
// playAudio ainda em andamento (via o token) - usado tanto no início de toda
// nova chamada de playAudio quanto exportado como pararAudio() pra telas que
// precisam interromper sem necessariamente tocar outro áudio em seguida (ex:
// trocar de flashcard enquanto o áudio do card anterior ainda está tocando).
function cancelarAudioAtual() {
    const meuToken = ++currentToken;

    if (currentAudio && currentAudio.pause) {
        // muted ANTES de pause() - relatado que em algumas WebViews Android
        // o pause() sozinho não corta o som na hora (buffer de áudio nativo
        // já enfileirado no MediaCodec do aparelho não é necessariamente
        // interrompido só porque o elemento HTML pausou). muted=true corta
        // a saída de áudio imediatamente, independente do estado interno de
        // buffer/decodificação - camada de segurança a mais, redundante com
        // pause() em navegadores normais mas decisiva nos que não obedecem
        // pause() na hora.
        try {
            currentAudio.muted = true;
        } catch {
            // inofensivo - segue pras outras camadas de parada abaixo
        }

        currentAudio.pause();

        // pause() sozinho não é garantia de parada imediata em todas as
        // WebViews Android (relatado: áudio continuando a tocar depois de
        // "Lembrei"/"Não lembrei" em cartões do meio, fora do cenário de
        // último cartão). Zerar o tempo e desligar a fonte força o elemento
        // a soltar o recurso de mídia de vez, em vez de só sinalizar pausa -
        // mais agressivo, mas sempre seguro de chamar aqui (currentAudio já
        // está sendo descartado de qualquer forma).
        try {
            currentAudio.currentTime = 0;
            currentAudio.src = '';
            currentAudio.load();
        } catch {
            // alguns navegadores lançam ao mexer em currentTime/src de um
            // elemento já destruído/sem fonte - inofensivo, já vamos
            // descartar a referência de qualquer jeito.
        }
    }

    // speechSynthesis é um mecanismo de voz totalmente separado do <audio>
    // (usado em alguns fallbacks) - cancelar aqui também, não só no
    // chamador, garante que pararAudio() sozinho já corta qualquer voz
    // tocando, não importa qual dos dois mecanismos está ativo.
    if (typeof window !== 'undefined' && window.speechSynthesis) {
        try {
            window.speechSynthesis.cancel();
        } catch {
            // ignora - mesmo raciocínio acima
        }
    }

    currentAudio = null;
    limparMediaSession();

    return meuToken;
}

export function pararAudio() {
    cancelarAudioAtual();
}

// Cache em memória das buscas de áudio (natural via ElevenLabs e padrão via
// treino.php), por texto+idioma - permite pré-carregar (preloadAudio) assim
// que um card aparece, em vez de só buscar no momento do clique em "Ouvir",
// que é quando o atraso da voz natural é sentido. playAudio consome o mesmo
// cache, então se o preload já rodou, tocar é instantâneo; se não, cai no
// mesmo fetch de sempre.
const CACHE_AUDIO_MAX = 20;
const cacheAudio = new Map(); // chave -> Promise<resultado>

function chaveCacheAudio(tipo, lang, text) {
    return `${tipo}::${lang}::${text}`;
}

// O cache (memória e Service Worker) guarda o áudio natural só pelo texto -
// não sabe qual personagem/voz foi usado pra gerar. Sem isso, trocar a voz
// em Configurações não tinha efeito nenhum em frases já ouvidas antes: o
// áudio antigo (com a voz de antes) continuava sendo servido do cache pra
// sempre. Chamado depois de salvar uma nova voz com sucesso.
export async function limparCacheVozNatural() {
    for (const chave of cacheAudio.keys()) {
        if (chave.startsWith("natural::")) {
            cacheAudio.delete(chave);
        }
    }

    if (typeof caches !== "undefined") {
        try {
            await caches.delete("tts-cache-natural-v4");
        } catch {
            // sem Cache Storage disponível (ex: navegador sem suporte) - a
            // troca de voz ainda funciona pras próximas frases nunca
            // ouvidas antes, só não invalida o que já estava cacheado.
        }
    }
}

function obterOuBuscarAudio(chave, criarPromise) {
    if (!cacheAudio.has(chave)) {
        if (cacheAudio.size >= CACHE_AUDIO_MAX) {
            cacheAudio.delete(cacheAudio.keys().next().value);
        }
        const promise = criarPromise();
        cacheAudio.set(chave, promise);
        // não guarda falha de rede no cache - permite tentar de novo depois
        promise.catch(() => cacheAudio.delete(chave));
    }
    return cacheAudio.get(chave);
}

async function buscarAudiosPadrao(cleanText, voiceLang) {
    const API_URL = import.meta.env.VITE_API_URL;
    const url =
        `${API_URL}/controller/treino.php?action=voice` +
        "&text=" + encodeURIComponent(cleanText) +
        "&lang=" + encodeURIComponent(voiceLang);

    const res = await fetch(url);
    if (!res.ok) {
        throw new Error("Erro HTTP: " + res.status);
    }

    const audios = await res.json();
    if (!Array.isArray(audios) || audios.length === 0) {
        throw new Error("Áudios inválidos");
    }

    return audios;
}

// Pré-busca o(s) áudio(s) de um texto sem tocar, pra já estarem prontos
// quando o usuário clicar em "Ouvir". Mesma regra de elegibilidade de voz
// natural que playAudio - se o limite da voz natural já tiver sido
// atingido (ou der erro), pré-carrega a voz padrão também, como fallback.
// lado (opcional): mesmo parâmetro de playAudio - precisa chegar aqui
// também pros contextos "sem limite" (ver tts.php) valerem igual no
// preload, não só no play explícito. Achado implementando o preload de
// TreinoPalavras: sem isso, pré-carregar as palavras do banco consumia a
// cota de voz natural (inclusive as 10 vitalícias do limitado) por trás,
// mesmo que o usuário nunca chegasse a clicar em boa parte delas.
export function preloadAudio(text, user, lang = null, forcarVozPadrao = false, lado = null) {
    if (!text || !user) return;

    forcarVozPadrao = forcarVozPadrao || !vozNaturalDisponivelParaIdioma(user, lado);

    const voiceLang = lang || user?.learning_language;

    const ladoTreinoPalavra = lado === "treinoPalavra";
    const semLimiteNatural = ladoTreinoPalavra;

    if (!forcarVozPadrao && (semLimiteNatural || (!cotaNaturalEsgotada(user) && !limiteReproducoesLimitadoAtingido(user))) && (user.plano === 1 || user.plano === 3)) {
        const chaveNatural = chaveCacheAudio("natural", voiceLang, text);
        const promiseNatural = obterOuBuscarAudio(chaveNatural, () => gerarAudio(text, true, ladoTreinoPalavra ? "treino_palavra" : null, voiceLang));

        promiseNatural.then((resultado) => {
            if (resultado?.limiteAtingido) {
                marcarCotaNaturalEsgotada(user);
                // Tira do cache em memória assim que resolvido - mesma razão
                // de playAudio (ver comentário lá): sem isso, essa frase
                // específica ficava presa com "limite atingido" cacheado pro
                // resto da sessão, mesmo depois da cota voltar (virada de
                // dia sem fechar o app/PWA, upgrade de plano) - playAudio()
                // reaproveitava esse resultado velho em vez de tentar de
                // novo, caindo sempre na voz/velocidade padrão pra essa
                // frase específica mesmo com a voz natural já disponível de
                // novo. Reportado como "a voz natural volta com a
                // velocidade da voz do Google, só nessa frase".
                cacheAudio.delete(chaveNatural);
            }
            if (!resultado?.url) {
                const cleanText = text.trim().replace(/^"|"$/g, '');
                const chavePadrao = chaveCacheAudio("padrao", voiceLang, cleanText);
                obterOuBuscarAudio(chavePadrao, () => buscarAudiosPadrao(cleanText, voiceLang));
            }
        });
    } else {
        const cleanText = text.trim().replace(/^"|"$/g, '');
        const chavePadrao = chaveCacheAudio("padrao", voiceLang, cleanText);
        obterOuBuscarAudio(chavePadrao, () => buscarAudiosPadrao(cleanText, voiceLang));
    }
}

// onAudioIniciado (opcional): chamado no instante em que a reprodução
// realmente começa (depois de qualquer busca/geração) - permite quem chamou
// mostrar um indicador de "gerando áudio..." só durante a espera de rede,
// sem precisar duplicar a lógica de busca em cada tela (útil sobretudo pro
// limitado, que não pré-carrega o verso do flashcard - ver Flashcards.jsx -
// então a geração acontece na hora do flip, de forma perceptível).
// lado ("frente"|"verso"|"vozNaturalIa", obrigatório na prática): determina
// a velocidade (ver velocidadePreferida/aplicarVelocidade acima), não
// importa qual voz termine tocando por trás. "frente"/"verso" = lado do
// cartão (nativo/aprendendo) em telas com cartão de flip normal (Flashcards,
// DigitarTexto etc.). "vozNaturalIa" = treinos de IA (Frase do Dia,
// Perguntas, Tradução Reversa) - lá não é por lado de cartão, é sempre voz
// natural, configuração própria.
export const playAudio = async (text, user, ia = false, lang = null, forcarVozPadrao = false, velocidadeNormal = false, onAudioIniciado = null, lado = null) => {
    const API_URL = import.meta.env.VITE_API_URL;
    if (!text) return;

    forcarVozPadrao = forcarVozPadrao || !vozNaturalDisponivelParaIdioma(user, lado);

    // Dica "dá pra mudar a velocidade em Configurações" na primeira vez que o
    // usuário ouve um áudio de verdade (treino, perguntas, frases por IA).
    // velocidadeNormal=true identifica o jogo Chuva de Frases (único chamador
    // que usa esse parâmetro) - lá o áudio é sempre no tom normal de
    // propósito, então a dica de velocidade não faz sentido nesse contexto.
    if (!velocidadeNormal) {
        dispatchPrimeiroAudio(user);
    }

    const voiceLang = lang || user?.learning_language;

    const myToken = cancelarAudioAtual();

    // Voz natural (ElevenLabs): liberada pro plano premium (1, limite diário)
    // e, como amostra grátis, pro plano limitado (3, limite vitalício) -
    // ambos controlados pelo backend. Se der erro genérico (rede, API fora),
    // cai pra voz padrão abaixo. Mas se o motivo for limite atingido, não
    // reproduz nada - só mostra o modal premium.
    // forcarVozPadrao ignora o plano e usa sempre a voz gratuita (ex: frente
    // do flashcard em DigitarTexto.jsx, que não deve gastar cota de voz premium).
    //
    // Bloco inteiro envolto em try/catch - playAudio() tem o contrato
    // implícito (usado por vários chamadores, ex: espera do último cartão em
    // Flashcards.jsx) de sempre RESOLVER, nunca rejeitar. Sem essa proteção,
    // um erro aqui dentro (rede, audio.play() etc.) rejeitava a Promise e
    // travava quem await'ava ela sem try/catch próprio.
    // Treinos de IA - dois contextos com alcance diferente (ver
    // CONTEXTOS_AUDIO_SEM_LIMITE_PREMIUM/QUALQUER_PLANO em tts.php):
    // - "vozNaturalIa" (Perguntas, Tradução Reversa): sem bloqueio de cota
    //   só pro PREMIUM. São recursos DIÁRIOS pro limitado (usa todo dia),
    //   então o controle de custo continua fazendo sentido pra ele aí.
    // - "vozNaturalIaFraseDoDia" (só Frase do Dia / treinoIA.jsx): sem
    //   bloqueio de cota pra QUALQUER plano. A Frase do Dia do limitado é
    //   uma amostra VITALÍCIA única (1 vez na vida, nunca mais até virar
    //   premium) - não existe custo recorrente a controlar aqui, então não
    //   faz sentido limitar voz/tamanho de texto só nessa única vez (pedido
    //   explícito do usuário).
    // Em ambos, o "lado" (independente de bypassar cota ou não) também
    // manda o contexto certo pro backend pular um teto de caracteres por
    // chamada que não faz sentido pra esse conteúdo - ver tts.php.
    const ladoVozNaturalIaPremium = lado === "vozNaturalIa";
    const ladoVozNaturalIaQualquerPlano = lado === "vozNaturalIaFraseDoDia";
    // Palavra isolada no banco de palavras (TreinoPalavras.jsx) - nunca
    // gasta/bloqueia cota de voz natural, em QUALQUER plano com acesso a ela
    // (premium e limitado), decisão explícita do usuário - um clique por
    // palavra gera muito mais chamadas do que tocar a frase inteira.
    const ladoTreinoPalavra = lado === "treinoPalavra";
    const semLimiteNatural = ladoVozNaturalIaQualquerPlano || ladoTreinoPalavra || (ladoVozNaturalIaPremium && user?.plano === 1);

    try {
    if (!forcarVozPadrao && (semLimiteNatural || (!cotaNaturalEsgotada(user) && !limiteReproducoesLimitadoAtingido(user))) && (user.plano === 1 || user.plano === 3)) {
        // Reserva o slot ANTES do fetch (que é assíncrono) - contar só depois
        // de buscar o áudio permitia que múltiplas chamadas simultâneas (ex:
        // acertar vários pares rápido em Emparelhar.jsx, ou tocar frases
        // diferentes em sequência rápida em Frases.jsx) todas enxergassem a
        // MESMA contagem ainda não incrementada e passassem juntas, furando
        // o teto de 10 em paralelo. Reservar aqui é conservador (uma
        // tentativa que falha depois ainda consome o slot), mas nunca deixa
        // passar do limite - a prioridade é o teto ser confiável. Não conta
        // pro teto local do limitado quando é voz natural sem limite (essa
        // reprodução não é restringida por essa cota de qualquer forma) -
        // mas isso só acontece pro premium, então na prática o limitado
        // sempre conta normalmente aqui.
        if (!semLimiteNatural && user.plano === 3 && registrarReproducaoNaturalLimitado(user)) {
            marcarCotaNaturalEsgotada(user);
            avisarLimiteAudioSeNecessario(user);
        }

        const chaveNatural = chaveCacheAudio("natural", voiceLang, text);
        let resultado;
        try {
            resultado = await obterOuBuscarAudio(chaveNatural, () => gerarAudio(text, false, ladoVozNaturalIaQualquerPlano ? "voz_natural_ia_frase_dia" : (ladoTreinoPalavra ? "treino_palavra" : (ladoVozNaturalIaPremium ? "voz_natural_ia" : null)), voiceLang));
        } catch {
            // Cai pro fallback de voz padrão abaixo em vez de travar em
            // silêncio com uma exceção não capturada.
            resultado = null;
        }

        // A URL do blob é de uso único (revogada depois de tocar) - tira do
        // cache assim que consumida, senão um replay reusaria uma URL já
        // revogada e o áudio falharia em silêncio. Uma próxima reprodução
        // busca de novo (sem cache, como antes do preload existir).
        // "limite atingido" também precisa sair do cache aqui - é um valor
        // RESOLVIDO (não uma rejeição, que já limpa sozinha via .catch
        // acima), então sem isso essa mesma frase ficava presa com esse
        // resultado cacheado pelo resto da sessão do app, mesmo depois do
        // limite ser corrigido/deixar de se aplicar (ex: upgrade de plano).
        if (resultado?.url || resultado?.limiteAtingido) {
            cacheAudio.delete(chaveNatural);
        }

        if (resultado?.limiteAtingido) {
            // Marca ANTES de qualquer coisa - a partir daqui, nenhuma outra
            // frase (mesmo já pré-carregada com sucesso antes do limite
            // acabar) volta a tentar voz natural nesta sessão/dia.
            marcarCotaNaturalEsgotada(user);

            // Mostra o toast (só uma vez por conta/dia, ver
            // avisarLimiteAudioSeNecessario), mas SEMPRE segue pro fallback
            // de voz padrão abaixo - antes, só na primeira vez que o limite
            // aparecia na sessão o código dava "return" aqui, deixando o
            // clique em "Ouvir" sem tocar nada (nem o fallback), parecendo
            // travado. Da segunda vez em diante já caía certo no fallback -
            // agora é sempre consistente.
            avisarLimiteAudioSeNecessario(user);
        } else if (resultado?.url) {
            // uma chamada mais recente já assumiu o controle enquanto aguardávamos o áudio
            if (myToken !== currentToken) {
                URL.revokeObjectURL(resultado.url);
                return;
            }

            const audio = new Audio(resultado.url);
            currentAudio = audio;

            // Velocidade da voz natural - ver velocidadePreferida/aplicarVelocidade
            // (única fonte de verdade, compartilhada com o ramo de voz padrão
            // abaixo).
            aplicarVelocidade(audio, velocidadeNormal, lado);
            onAudioIniciado?.();
            marcarMediaSessionTocando();

            // Espera o áudio terminar de verdade antes de resolver - quem
            // chama (ex: jogo Chuva de Frases) precisa saber quando a
            // reprodução acabou pra prosseguir só depois disso.
            await new Promise((resolve) => {
                audio.onended = () => {
                    URL.revokeObjectURL(resultado.url);
                    currentAudio = null;
                    limparMediaSession();
                    resolve();
                };
                audio.onerror = () => {
                    currentAudio = null;
                    limparMediaSession();
                    resolve();
                };
                // onpause é essencial - sem ele, quando cancelarAudioAtual()
                // pausa esse áudio de fora (usuário avançou de cartão), essa
                // Promise nunca resolvia (pause() não dispara ended/error),
                // travando playAudio() indefinidamente em vez de liberar a
                // função pra quem chamou - nesse caminho é a voz PREMIUM
                // (natural), o mais usado no dia a dia.
                audio.onpause = () => {
                    URL.revokeObjectURL(resultado.url);
                    if (currentAudio === audio) {
                        currentAudio = null;
                    }
                    resolve();
                };
                audio.play().catch(() => resolve());
            });

            return;
        }
    }
    } catch (err) {
        console.error("Erro na voz natural, caindo pro fallback de voz padrão:", err);
    }

    try {
        const cleanText = text.trim().replace(/^"|"$/g, '');
        const chavePadrao = chaveCacheAudio("padrao", voiceLang, cleanText);
        const audios = await obterOuBuscarAudio(chavePadrao, () => buscarAudiosPadrao(cleanText, voiceLang));

        // uma chamada mais recente já assumiu o controle enquanto buscávamos o áudio
        if (myToken !== currentToken) return;

        // controle de execução
        currentAudio = { playing: true };
        onAudioIniciado?.();
        marcarMediaSessionTocando();

        for (const base64 of audios) {

            // se cancelado por uma chamada mais recente
            if (myToken !== currentToken || !currentAudio || currentAudio.playing !== true) break;

            const byteArray = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
            const blob = new Blob([byteArray], { type: "audio/mpeg" });
            const urlAudio = URL.createObjectURL(blob);

            const audio = new Audio(urlAudio);
            currentAudio = audio;

            // A voz padrão (Google) não tem parâmetro de velocidade na API,
            // então aplicamos no player - disponível em qualquer plano,
            // diferente da escolha de voz (só premium). Velocidade da voz
            // padrão - ver velocidadePreferida/aplicarVelocidade (única fonte
            // de verdade, compartilhada com o ramo de voz natural acima).
            aplicarVelocidade(audio, velocidadeNormal, lado);

            await audio.play().catch(err => {
                console.error("ERRO PLAY:", err);
            });

            // onpause é essencial aqui - sem ele, quando cancelarAudioAtual()
            // pausa esse áudio de fora (usuário clicou "Lembrei"/"Não
            // lembrei"), essa Promise nunca resolvia (pause() não dispara
            // ended/error), travando esse loop e o playAudio() inteiro
            // indefinidamente em vez de liberar a função pra quem chamou.
            await new Promise(resolve => {
                audio.onended = resolve;
                audio.onerror = resolve;
                audio.onpause = resolve;
            });

            URL.revokeObjectURL(urlAudio);
        }

        limparMediaSession();

        if (myToken === currentToken) {
            currentAudio = null;
        }

    } catch (err) {
        limparMediaSession();
        console.error("Erro ao tocar áudio:", err);
        if (myToken === currentToken) {
            currentAudio = null;
        }
    }
};

// Retorna { limiteAtingido: true }, { url } ou null (erro genérico - cai
// pro fallback de voz padrão, e é também o que acontece quando o backend
// recusa um preload perto do fim da cota diária do premium pra reservar os
// últimos usos pra um play explícito - ver AUDIO_IA_RESERVA_PRELOAD_PREMIUM
// em controller/tts.php).
// isPreload vai num header (não na querystring) porque a querystring é a
// chave de cache do service worker - se fosse na URL, o preload e o play
// explícito da mesma frase virariam URLs diferentes e nunca reaproveitariam
// o áudio já baixado um do outro.
// contexto (opcional): identifica um caso que pula o bloqueio de cota do
// lado do servidor (ver tts.php) - hoje só "voz_natural_ia" (treinos de IA,
// onde a voz natural é sempre tentada, nunca bloqueada pela cota).
// idioma: ACHADO durante a migração pra Google Cloud TTS (ver
// api/GoogleTts.php) - essa chamada nunca mandou idioma nenhum pro backend
// (sempre caía no "pt" padrão do controller). Inofensivo com a OpenAI (voz
// igual pra qualquer idioma, só afetava a chave de cache em disco); crítico
// com o Google (o idioma escolhe o MODELO de voz) - sem isso, toda voz
// natural do app sairia com voz portuguesa, não importa o que o aluno
// estivesse aprendendo.
const gerarAudio = async (texto, isPreload = false, contexto = null, idioma = null) => {
    const API_URL = import.meta.env.VITE_API_URL;

    try {
        // GET (não POST) de propósito - permite o service worker cachear a
        // resposta por URL (ver vite.config.js, cache "tts-cache-natural"),
        // pra um replay da mesma frase não gerar áudio (nem cobrar cota) de
        // novo. Com POST o texto ficaria só no corpo, fora da URL, e não
        // dava pra cachear.
        const url =
            `${API_URL}/controller/tts.php?action=stream_audio` +
            "&texto=" + encodeURIComponent(texto) +
            (idioma ? "&idioma=" + encodeURIComponent(idioma) : "") +
            (contexto ? "&contexto=" + encodeURIComponent(contexto) : "");

        const res = await fetch(url, {
            method: "GET",
            headers: {
                "Authorization": "Bearer " + localStorage.getItem("token"),
                ...(isPreload ? { "X-Tts-Preload": "1" } : {})
            }
        });

        // 429 = limite atingido (ver controller/tts.php) - não é um erro
        // genérico, precisa continuar pra checagem de limite_atingido no
        // corpo abaixo em vez de cair direto no throw genérico, senão o
        // fallback pra voz padrão (mais adiante em playAudio) nunca acontece.
        if (!res.ok && res.status !== 429) {
            throw new Error("Erro HTTP: " + res.status);
        }

        const contentType = res.headers.get("content-type");

        if (!contentType || !contentType.includes("audio")) {
            const text = await res.text();
            console.error("Resposta não é áudio:", text);

            try {
                const data = JSON.parse(text);
                if (data.limite_atingido) {
                    return { limiteAtingido: true };
                }
            } catch {
                // resposta não era JSON - segue pro fallback normal abaixo
            }

            await descartarCacheAudioNatural(url);
            throw new Error("API não retornou áudio");
        }

        const blob = await res.blob();

        if (blob.size === 0) {
            await descartarCacheAudioNatural(url);
            throw new Error("Áudio vazio");
        }

        return { url: URL.createObjectURL(blob) };

    } catch (err) {
        console.error("Erro ao gerar áudio:", err);
        return null;
    }
};

// O service worker cacheia QUALQUER resposta 200 dessa URL por até 1 ano
// (CacheFirst, ver src/sw.js, cache "tts-cache-natural-v4") - se o conteúdo
// vier inválido (não-áudio ou vazio) por qualquer motivo pontual/transitório
// no backend, essa mesma frase ficava presa reproduzindo o fallback de voz
// padrão pra sempre, mesmo depois do backend voltar a funcionar, porque o SW
// nunca mais ia à rede de novo pra essa URL exata. Apaga a entrada ruim do
// cache do SW assim que detectada, pra próxima tentativa buscar de verdade.
async function descartarCacheAudioNatural(url) {
    try {
        if (typeof caches === "undefined") return;
        const cache = await caches.open("tts-cache-natural-v4");
        await cache.delete(url);
    } catch {
        // Cache Storage indisponível (ex: contexto sem service worker) -
        // sem problema, só perde a auto-recuperação, não quebra nada.
    }
}