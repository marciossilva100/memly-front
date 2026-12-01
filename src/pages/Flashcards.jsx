import { useParams, useNavigate,useLocation } from "react-router-dom";
import { useState, useEffect, useRef } from "react";
import { playAudio, preloadAudio, pararAudio } from "../utils/audioPlayer";
import { Volume, RefreshCw, Loader2, Gauge } from "lucide-react";
import { fetchComTimeout } from "../utils/fetchComTimeout";
import { carregarFrasesIaVistas, salvarFrasesIaVistas } from "../utils/frasesIaVistas";

// import { gerarAudio } from "../services/elevenlabs";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "react-i18next";
import imgChapeuFormatura from "../assets/img/chapeu_formatura.png"
import FlipTimeHintBalloon from "../components/FlipTimeHintBalloon";
import ModalVelocidadeTreino from "../components/ModalVelocidadeTreino";

export default function Flashcards() {
  const { t } = useTranslation();

  const { id, mode } = useParams();
  const navigate = useNavigate();

  const [velocidadeModalAberto, setVelocidadeModalAberto] = useState(false);
  const [frases, setFrases] = useState([]);
  const [index, setIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [showButton, setShowButton] = useState(true);
  const [finished, setFinished] = useState(false);
  const [progress, setProgress] = useState(0);
  const [hasBeenFlipped, setHasBeenFlipped] = useState(false); // NOVO: controla se o card já foi virado alguma vez
  // Trava nextCard contra toque duplo (ou rede lenta) enquanto o await de
  // trainingUpdate está em andamento - sem isso, duas chamadas concorrentes
  // liam o mesmo `index` do closure e pulavam 2 posições de uma vez,
  // deixando index fora dos limites de `frases` e derrubando o render.
  const [avancando, setAvancando] = useState(false);
  const flipTimeoutRef = useRef(null);
  // Guarda a Promise do áudio do verso em andamento - só usada no ÚLTIMO
  // cartão (ver nextCard), pra esperar a pronúncia terminar antes de
  // mostrar a tela de resultado, em vez de cortar o áudio igual acontece
  // normalmente ao avançar pro próximo cartão (onde cortar é esperado -
  // o aluno já está olhando pro cartão seguinte).
  const audioVersoPromiseRef = useRef(null);
  const API_URL = import.meta.env.VITE_API_URL;
  const [listIdCorrectPhrase, setListIdCorrectPhrase] = useState([]);
  const [listIdIncorrectPhrase, setListIdIncorrectPhrase] = useState([]);
  const [answeredCount, setAnsweredCount] = useState(0);
  const { user } = useAuth();
  const location = useLocation();
  const correctIds = location.state?.correctIds || [];
  const [vh, setVh] = useState(window.innerHeight);
  const [viewportTop, setViewportTop] = useState(0);
  // Só pro limitado (sem preload do verso, ver useEffect abaixo) - mostra
  // que a pronúncia natural está sendo gerada de verdade em vez de parecer
  // travado durante a espera de rede/geração.
  const [buscandoAudioVerso, setBuscandoAudioVerso] = useState(false);
  const [buscandoAudioFrente, setBuscandoAudioFrente] = useState(false);

  // Para o áudio em reprodução ao sair da tela (troca de rota) - sem isso,
  // o áudio seguia tocando mesmo depois do usuário já ter navegado embora.
  useEffect(() => () => pararAudio(), []);

  // h-dvh sozinho não é confiável dentro da WebView do Capacitor no iOS
  // (o card ficava baixo demais). Mesma solução usada em DigitarTexto:
  // acompanha o visualViewport de verdade e trava o body no lugar.
  useEffect(() => {
    const vv = window.visualViewport;

    const handleResize = () => {
      setVh(vv?.height || window.innerHeight);
      setViewportTop(vv?.offsetTop || 0);
    };

    handleResize();

    vv?.addEventListener("resize", handleResize);
    vv?.addEventListener("scroll", handleResize);

    const originalOverflow = document.body.style.overflow;
    const originalPosition = document.body.style.position;
    const originalTop = document.body.style.top;
    const originalWidth = document.body.style.width;
    document.body.style.overflow = "hidden";
    document.body.style.position = "fixed";
    document.body.style.top = "0";
    document.body.style.width = "100%";

    return () => {
      vv?.removeEventListener("resize", handleResize);
      vv?.removeEventListener("scroll", handleResize);
      document.body.style.overflow = originalOverflow;
      document.body.style.position = originalPosition;
      document.body.style.top = originalTop;
      document.body.style.width = originalWidth;
    };
  }, []);

  // Tempo até o card virar sozinho é dinâmico, proporcional ao tamanho do
  // texto que o usuário está aprendendo (texto_traduzido - o lado que ele
  // precisa tentar produzir de cabeça antes do flip automático revelar a
  // resposta). Um texto de 1 palavra não precisa do mesmo tempo que uma
  // frase inteira. Teto de 18s pra nunca deixar o usuário esperando demais
  // mesmo num texto bem longo. Substitui a antiga preferência fixa em
  // Configurações ("Tempo pra virar o cartão"), removida por não fazer
  // mais sentido com o tempo variando por cartão.
  // Calibrado com frases reais do app (~80-110 caracteres, o "texto longo"
  // comum aqui) pra chegar perto do teto de 18s nelas, em vez de só textos
  // extremos baterem no teto - com 110ms/caractere isso ficava em 12-15s.
  const TEMPO_BASE_FLIP = 4000; // ms mínimos, mesmo pra texto de 1 palavra
  const MS_POR_CARACTERE_FLIP = 140; // ms adicionais por caractere do texto-alvo
  const FLIP_TIME_MAXIMO = 18000;
  const tamanhoTextoAlvo = frases[index]?.texto_traduzido?.length || 0;
  const FLIP_TIME = Math.min(TEMPO_BASE_FLIP + tamanhoTextoAlvo * MS_POR_CARACTERE_FLIP, FLIP_TIME_MAXIMO);
  const FLIP_DURATION = 400;

  const RADIUS = 42;
  const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

  useEffect(() => {

    const endpoint = ['traine'].includes(mode)
      ? 'controller/treino.php'
      : 'controller/frases.php';

    fetchComTimeout(`${API_URL}/${endpoint}`, {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + localStorage.getItem("token")
      },
      body: JSON.stringify({
        action: mode,
        category_id: id,
        correctIds:(correctIds ? correctIds : '')
      })
    })
      .then(res => res.json())
      .then(data => {

        // Categoria sem nenhuma frase pronta pra esse modo agora (ex: todas
        // ainda esperando as 2h de "memorizando" antes de virar "em treino")
        // - sem isso, "frases" nunca deixava de ser [], e a checagem
        // "if (!frases.length)" abaixo ficava girando pra sempre, igual ao
        // problema que o catch logo abaixo já resolve pra falha de rede.
        if (!data.length) {
          navigate("/home");
          return;
        }

        const embaralhadas = [...data];
        for (let i = embaralhadas.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [embaralhadas[i], embaralhadas[j]] = [embaralhadas[j], embaralhadas[i]];
        }

        // Frase gerada pela IA diária (selo "Nova" em Frases.jsx, balão "Nova
        // frase disponível" na Home) marcada como vista assim que entra no
        // deck de flashcards - o usuário já tá estudando ela aqui, não faz
        // sentido o aviso continuar depois disso (bug real reportado: usuário
        // estudou a frase e o balão da Home continuava aparecendo).
        const idsFraseIaDoDeck = embaralhadas
          .filter((f) => Number(f.gerada_ia_diaria) === 1)
          .map((f) => f.id);
        if (idsFraseIaDoDeck.length) {
          const vistas = carregarFrasesIaVistas();
          idsFraseIaDoDeck.forEach((fid) => vistas.add(fid));
          salvarFrasesIaVistas(vistas);
        }

        setFrases(embaralhadas);
        setIndex(0);
        setIsFlipped(false);
        setShowButton(true);
        setHasBeenFlipped(false); // Reset quando carregar novo deck
        setFinished(false);
        setProgress(0);

        setListIdCorrectPhrase([]);
        setListIdIncorrectPhrase([]);

      })
      // Sem isso, uma falha/timeout de rede deixava o spinner de loading
      // (linha "if (!frases.length)" abaixo) girando pra sempre, sem
      // nenhuma forma do usuário sair dali a não ser fechando o app.
      .catch((error) => {
        console.error("Erro ao carregar frases do treino:", error);
        navigate("/home");
      });

    // API_URL é constante, navigate é estável (react-router) e correctIds só
    // deve valer na entrada da tela (não deve refazer a busca se o state da
    // rota mudar sem trocar de tela de fato) - só id/mode devem reiniciar o deck.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, mode]);

  // O áudio do texto nativo só toca sozinho se o usuário tiver ativado
  // "Tocar áudio automaticamente na frente do cartão" em Configurações
  // (zaldemy_autoplay_frente, preferência só do dispositivo) - por padrão
  // só toca quando clica em "Ouvir" (mesma regra de DigitarTexto.jsx).
  useEffect(() => {
    if (!frases[index]?.texto_nativo || !user) return;
    if (localStorage.getItem('zaldemy_autoplay_frente') !== '1') return;

    playAudio(frases[index].texto_nativo, user, false, user?.native_language || user?.learning_language, true, false, null, "frente");
  }, [index, frases, user]);

  // Pré-carrega o áudio do verso (texto_traduzido) assim que o card atual
  // fica disponível - não só quando o usuário vira o card. Sem isso, o
  // playAudio() em flipCard() só começava a buscar/gerar o áudio no
  // momento do flip, com o atraso de rede/geração caindo bem na hora que
  // devia ser instantâneo. Mesmos parâmetros (lang/forcarVozPadrao) do
  // playAudio chamado no flip, pra cair no mesmo cache.
  //
  // Vale pra premium e limitado (decisão explícita do usuário - prioriza
  // reprodução instantânea sobre economizar a amostra vitalícia navegando
  // sem ouvir) - a própria preloadAudio() já para de tentar voz natural
  // sozinha assim que a cota do limitado (10 reproduções, ver
  // limiteReproducoesLimitadoAtingido em audioPlayer.js) ou o limite diário
  // do backend (AUDIO_IA_LIMITE_VITALICIO_LIMITADO em tts.php) acabar.
  useEffect(() => {
    if (!frases[index]?.texto_traduzido || !user) return;
    preloadAudio(frases[index].texto_traduzido, user);
  }, [index, frases, user]);

  function flipCard() {
    const willFlip = !isFlipped;

    // Alterna entre virado e não virado
    setIsFlipped(willFlip);

    // Marca que o card já foi virado pelo menos uma vez
    if (!hasBeenFlipped) {
      setHasBeenFlipped(true);
    }

    // Cancelar qualquer timeout anterior antes de configurar o novo
    if (flipTimeoutRef.current) {
      clearTimeout(flipTimeoutRef.current);
      flipTimeoutRef.current = null;
    }

    // Quando virar para o verso (isFlipped se tornando true)
    if (willFlip) {
      // Esconde o botão "Mostrar" quando o card é virado pela primeira vez
      if (showButton) {
        setShowButton(false);
      }

      const currentIndex = index;
      flipTimeoutRef.current = setTimeout(() => {
        setBuscandoAudioVerso(true);
        audioVersoPromiseRef.current = playAudio(frases[currentIndex].texto_traduzido, user, false, null, false, false, () => setBuscandoAudioVerso(false), "verso")
          .finally(() => setBuscandoAudioVerso(false));
        flipTimeoutRef.current = null;
      }, FLIP_DURATION / 2);
    }
  }

  // progresso e flip automático
  useEffect(() => {

    if (!frases.length || finished) {
      setProgress(0);
      return;
    }

    // Só inicia o timer se o card NÃO estiver virado E o botão ainda estiver visível (primeira vez)
    if (!isFlipped && showButton) {
      const start = Date.now();

      const interval = setInterval(() => {

        const elapsed = Date.now() - start;
        const percent = Math.min((elapsed / FLIP_TIME) * 100, 100);

        setProgress(percent);

        if (percent === 100) {
          clearInterval(interval);
          flipCard(); // Vira automaticamente
        }

      }, 100);

      return () => clearInterval(interval);
    } else {
      setProgress(0);
    }

    // FLIP_TIME e flipCard ficam de fora de propósito: os dois mudam a
    // cada render (FLIP_TIME depende do texto do cartão atual, flipCard é
    // recriada em toda renderização) - incluir os dois aqui reiniciaria o
    // timer de progresso em qualquer re-render alheio (ex: mudança de
    // buscandoAudioVerso), não só quando o cartão muda de verdade.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, frases, finished, isFlipped, showButton]);

  async function trainingUpdate(actionToSend, frase_id, statusCorrectPhrase) {

    // Sem timeout, um fetch() pendurado numa rede móvel instável (celular
    // real, fora do WiFi estável usado em teste local) nunca resolve nem
    // rejeita - o await em nextCard() ficava esperando pra sempre,
    // deixando avancando=true e os botões desabilitados pra sempre (bug
    // real reportado: tela travada em QUALQUER cartão, não só o último).
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);

    try {

      const res = await fetch(`${API_URL}/controller/treino.php`, {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + localStorage.getItem("token")
        },
        body: JSON.stringify({
          action: actionToSend,
          frase_id: [frase_id],
          category_id: id,
          statusCorrectPhrase: statusCorrectPhrase
        }),
        signal: controller.signal
      });

      const data = await res.json();

      if (!data.success) {
        console.log(data.message);
      }

    } catch (error) {

      console.log(error);

    } finally {

      clearTimeout(timeoutId);

    }

  }

  const nextCard = async (correct = false) => {

    if (avancando) return;
    setAvancando(true);

    // Função inteira envolta em try/finally - já apareceram DUAS causas
    // diferentes de tela travada aqui (rejeição não tratada no áudio do
    // último cartão, fetch sem timeout em trainingUpdate), cada uma
    // corrigida pontualmente na hora, mas o problema de fundo é mais
    // amplo: QUALQUER erro síncrono em QUALQUER linha daqui (ex:
    // window.speechSynthesis.cancel(), API instável em algumas WebViews
    // Android) interrompe a função antes de chegar no setAvancando(false)
    // do final, travando os botões pra sempre. O finally garante que isso
    // nunca mais trava independente de qual linha falhar.
    try {

    setAnsweredCount(prev => prev + 1);

    let updatedList = listIdCorrectPhrase;
    let updatedIncorrectList = listIdIncorrectPhrase;

    if (correct) {

      updatedList = [...listIdCorrectPhrase, frases[index].id];
      setListIdCorrectPhrase(updatedList);

    } else {

      updatedIncorrectList = [...listIdIncorrectPhrase, frases[index].id];
      setListIdIncorrectPhrase(updatedIncorrectList);

    }

    // No ÚLTIMO cartão, espera a pronúncia do verso terminar antes de
    // cortar o áudio e mostrar a tela de resultado - bug real reportado:
    // clicar em "Lembrei" cortava a pronúncia na hora e já pulava pra
    // nota, sem dar chance de ouvir. Nos cartões anteriores cortar é
    // esperado (o aluno já está indo pro próximo cartão); no último não
    // tem "próximo" pra tentar ouvir de novo, então vale esperar. Timeout
    // de segurança (8s) pra nunca travar o aluno se o áudio falhar.
    const ehUltimoCard = index + 1 >= frases.length;
    if (ehUltimoCard) {
      // Clique rápido demais: o setTimeout de FLIP_DURATION/2 que inicia o
      // áudio do verso ainda não disparou (hasBeenFlipped já liberou os
      // botões antes disso) - dispara o início do áudio agora em vez de só
      // cancelar, senão a pronúncia do último cartão nunca chegaria nem a
      // começar.
      if (flipTimeoutRef.current) {
        clearTimeout(flipTimeoutRef.current);
        flipTimeoutRef.current = null;
        setBuscandoAudioVerso(true);
        audioVersoPromiseRef.current = playAudio(frases[index].texto_traduzido, user, false, null, false, false, () => setBuscandoAudioVerso(false), "verso")
          .finally(() => setBuscandoAudioVerso(false));
      }

      if (audioVersoPromiseRef.current) {
        // Falha no áudio (ex: erro de rede) não pode travar o fluxo aqui -
        // sem o catch, uma rejeição interrompia nextCard() antes de chegar
        // em setAvancando(false) lá embaixo, deixando os botões desabilitados
        // pra sempre (bug real reportado: tela travada no último cartão).
        try {
          await Promise.race([
            audioVersoPromiseRef.current,
            new Promise((resolve) => setTimeout(resolve, 8000)),
          ]);
        } catch (err) {
          console.error("Falha ao tocar áudio do último cartão:", err);
        }
        audioVersoPromiseRef.current = null;
      }
    }

    // CAUSA RAIZ REAL do áudio não interrompendo, confirmada em log de
    // celular de verdade (depuração via cabo): window.speechSynthesis não
    // existe em várias WebViews Android (API incompleta, diferente do
    // Chrome desktop). Como essa chamada vinha ANTES de pararAudio() no
    // mesmo try, o erro "Cannot read properties of undefined (reading
    // 'cancel')" abortava o bloco ali mesmo - pararAudio() (que é quem de
    // fato pausa o <audio>) NUNCA chegava a rodar nesses aparelhos. Dois
    // try/catch separados agora: uma falha num mecanismo de voz nunca
    // impede o outro de rodar.
    try {
      pararAudio();
    } catch (err) {
      console.error("Falha ao pausar áudio:", err);
    }

    try {
      window.speechSynthesis?.cancel();
    } catch (err) {
      console.error("Falha ao cancelar speechSynthesis:", err);
    }

    if (flipTimeoutRef.current) {
      clearTimeout(flipTimeoutRef.current);
      flipTimeoutRef.current = null;
    }

    const statusCorrectPhrase = correct ? 1 : 0

    const actionToSend =
      mode === 'traine' ? 'trainee_finish' : mode;

    await trainingUpdate(actionToSend, frases[index].id, statusCorrectPhrase)

    setIsFlipped(false);
    setShowButton(true); // Mostra o botão novamente para o próximo card
    setHasBeenFlipped(false); // Reset para o próximo card
    setProgress(0);

    if (index + 1 < frases.length) {

      setIndex(prev => prev + 1);

    } else {

      // acertos/erros/porcentagem exibidos na tela de resultado são
      // recalculados no render a partir de listIdCorrectPhrase/
      // listIdIncorrectPhrase (ver mais abaixo), não precisam ser
      // computados aqui.
      setFinished(true);

    }

    } finally {

      setAvancando(false);

    }

  };

  if (!frases.length) {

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

  const acertos = listIdCorrectPhrase.length;
  const erros = listIdIncorrectPhrase.length;
  const totalPerguntas = frases.length;

  const porcentagem = totalPerguntas
    ? Math.round((acertos / totalPerguntas) * 100)
    : 0;

  function mensagemFinal() {

    if (porcentagem === 100) return t("congrats_all_correct");
    if (porcentagem >= 80) return t("excellent_performance");
    if (porcentagem >= 60) return t("very_good_continue");
    return t("keep_training_evolve");

  }

  if (finished) {

    return (
      <div className="h-screen flex items-center justify-center from-gray-900 to-gray-800 bg-gradient-to-br px-8">

        <div className="w-full max-w-md bg-gray-800/50 backdrop-blur-sm border border-gray-700 rounded-2xl shadow-2xl p-8 text-center">

          <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-[#4cb8c4]/10 border border-[#4cb8c4]/30 flex items-center justify-center text-3xl">
            {porcentagem >= 80 ? "🏆" : porcentagem >= 60 ? "👏" : "💪"}
          </div>

          <p className="text-lg text-white mb-2">{mensagemFinal()}</p>

          <div className="text-5xl font-extrabold text-[#4cb8c4] mb-2">
            {porcentagem}%
          </div>

          <p className="text-gray-300 mb-6">
            {t("results_summary", { acertos, erros })}
          </p>

          <button
            onClick={() => navigate("/home")}
            className="w-full px-6 py-3 bg-[#4cb8c4] hover:bg-[#3da5b0] text-white font-medium transition-colors rounded-full"
          >
            {t("back_to_home")}
          </button>

        </div>

      </div>
    );

  }

  // Segunda camada de proteção: se `index` ficar fora dos limites de
  // `frases` por qualquer motivo, cai aqui em vez de acessar frases[index]
  // undefined no JSX abaixo e derrubar o render (tela toda escura, sem
  // ErrorBoundary no app pra capturar o erro).
  if (!frases[index]) {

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

  const progressBar = frases.length
    ? (answeredCount / frases.length) * 100
    : 0;

  const progressBarVisible = answeredCount > 0
    ? Math.max(2, progressBar)
    : 0;

  // Altura do card como % da altura real da tela (vh, do visualViewport) em
  // vez de pixels fixos - mesma proporção usada em DigitarTexto.jsx (via
  // classes CSS h-[40%]/h-[30%]). Calculado em JS aqui porque o card fica
  // aninhado dentro de divs sem altura própria (não dá pra herdar % de CSS
  // corretamente sem reestruturar o layout) - com vh em JS o cálculo funciona
  // não importa a estrutura do DOM ao redor.
  const alturaCard = Math.round(vh * (vh <= 700 ? 0.30 : 0.40));

  return (

    <div style={{ height: vh, top: viewportTop }} className="fixed inset-x-0 flex px-6 pt-4 from-gray-900 to-gray-800 bg-gradient-to-br overscroll-none">
      <FlipTimeHintBalloon />
      <div className="overflow-y-auto flex-1 scrollbar-hide pb-24">

        <div className="relative text-center mb-4">

          <div
            className="text-left cursor-pointer"
            onClick={() => navigate("/home")}
          >
            <i className="bi bi-arrow-left text-2xl text-white"></i>
          </div>

          <h1 className="absolute inset-x-0 top-0 text-lg font-semibold text-white pointer-events-none">
            {t("translate_the_text")}
          </h1>

          <button
            type="button"
            onClick={() => setVelocidadeModalAberto(true)}
            className="absolute right-0 top-0 text-white"
          >
            <Gauge className="w-5 h-5" />
          </button>

        </div>

        <ModalVelocidadeTreino aberto={velocidadeModalAberto} aoFechar={() => setVelocidadeModalAberto(false)} />

        <div className="top-0 left-0 w-full h-2 bg-slate-200 overflow-hidden">

          <div
            className="h-full bg-[#4cb8c4] transition-all duration-300"
            style={{ width: `${progressBarVisible}%` }}
          />

        </div>

        <div className="pt-8">

          {/* Card com efeito 3D corrigido - altura proporcional à tela real
              (vh), não pixels fixos, senão em telas baixas (ex: iPhone SE/mini)
              o card ficava grande demais ou cortava. Mesma proporção de
              DigitarTexto.jsx. */}
          <div className="perspective flex justify-center" style={{ height: alturaCard }}>
            <div className="flashcard w-full h-full">
              <div
                className={`card w-full h-full ${isFlipped ? "flip" : ""}`}
                onClick={flipCard}
                style={{ cursor: "pointer" }}
              >
                <div className="card-front shadow-[0_10px_40px_rgba(0,0,0,0.08)] text-center px-8 py-10 [@media(max-height:700px)]:py-6 bg-[linear-gradient(to_right,#233245,#0d1425)] rounded-lg">
                  <span className="text-xl [@media(max-height:700px)]:text-lg">
                    {frases[index].texto_nativo}
                  </span>
                  <div className="absolute right-0 top-0 mt-3 me-3">
                    <RefreshCw className="text-white" />
                  </div>
                </div>

                <div className="card-back shadow-[0_10px_40px_rgba(0,0,0,0.09)] text-center px-8 py-10 [@media(max-height:700px)]:py-6 rounded-lg bg-[linear-gradient(to_right,#0d1425,#233245)]">
                  <span className="text-xl [@media(max-height:700px)]:text-lg text-white">
                    {hasBeenFlipped ? frases[index].texto_traduzido : ""}
                  </span>
                  <div className="absolute right-0 top-0 mt-3 me-3">
                    <RefreshCw className="text-white" />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Botão Ouvir nativo - aparece antes de virar o card */}
          {!isFlipped && (
            <div className="text-center flex justify-center mt-5">
              <button
                disabled={buscandoAudioFrente}
                onClick={(e) => {
                  e.preventDefault();
                  setBuscandoAudioFrente(true);
                  playAudio(frases[index].texto_nativo, user, false, user?.native_language || user?.learning_language, true, false, () => setBuscandoAudioFrente(false), "frente")
                    .finally(() => setBuscandoAudioFrente(false));
                }} className="px-4 py-2 rounded-md bg-slate-500 text-white text-sm transition flex disabled:opacity-70">
                {buscandoAudioFrente ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <Volume className="w-5 h-5" />
                )}
                {buscandoAudioFrente ? t("generating_audio") : t("listen")}
              </button>
            </div>
          )}

          {/* Botão Ouvir - aparece quando o card está mostrando o verso agora
              (isFlipped, não hasBeenFlipped - senão, ao virar de volta pra
              frente depois da primeira virada, os dois botões apareciam
              juntos, já que hasBeenFlipped nunca volta a false) */}
          {isFlipped && (
            <div className="text-center flex justify-center mt-5">
              <button
                disabled={buscandoAudioVerso}
                onClick={(e) => {
                  e.preventDefault();
                  setBuscandoAudioVerso(true);
                  playAudio(frases[index].texto_traduzido, user, false, null, false, false, () => setBuscandoAudioVerso(false), "verso")
                    .finally(() => setBuscandoAudioVerso(false));
                }} className="px-4 py-2 rounded-md bg-slate-500 text-white text-sm transition flex disabled:opacity-70">
                {buscandoAudioVerso ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <Volume className="w-5 h-5" />
                )}
                {buscandoAudioVerso ? t("generating_audio") : t("listen")}
              </button>
            </div>
          )}

          {/* Botão "Mostrar" - aparece apenas na PRIMEIRA VEZ que o card é carregado */}
          {!isFlipped && showButton && (

            <div className="fixed bottom-6 left-1/2 -translate-x-1/2">

              <svg width="96" height="96">

                <circle
                  cx="48"
                  cy="48"
                  r={RADIUS}
                  stroke="#e5e7eb"
                  strokeWidth="8"
                  fill="none"
                />

                <circle
                  cx="48"
                  cy="48"
                  r={RADIUS}
                  stroke="#3687bf"
                  strokeWidth="8"
                  fill="none"
                  strokeDasharray={CIRCUMFERENCE}
                  strokeDashoffset={CIRCUMFERENCE * (1 - progress / 100)}
                  style={{
                    transition: "stroke-dashoffset 0.1s linear",
                    transform: "rotate(-90deg)",
                    transformOrigin: "50% 50%"
                  }}
                />

              </svg>

              <button
                onClick={flipCard}
                className="absolute inset-0 m-auto bg-[#4cb8c4] text-white rounded-full w-20 h-20 shadow-lg transition active:scale-95"
              >
                {t("show")}
              </button>

            </div>

          )}

        </div>

        {/* Botões de avaliação - aparecem quando o card JÁ FOI VIRADO pelo menos uma vez.
            Fixed (não sticky) porque sticky só "gruda" quando o conteúdo é mais alto
            que a viewport - em telas muito altas (ex: Galaxy S20 Ultra) o conteúdo
            cabe inteiro sem precisar rolar, então o sticky nunca tinha nada pra
            grudar embaixo e os botões ficavam presos logo depois do card, no meio
            da tela, com um vão vazio enorme abaixo. */}
        {hasBeenFlipped && (

          <div className="fixed bottom-6 left-0 right-0 px-6 flex items-center justify-center gap-3">

            <button
              onClick={() => nextCard(false)}
              disabled={avancando}
              className="bg-gray-800/50 backdrop-blur-sm border border-gray-700 hover:bg-gray-700/50 text-white px-5 py-3 rounded-full shadow-lg transition active:scale-95 w-full disabled:opacity-50"
            >
              {t("didnt_remember")}
            </button>

            <button
              onClick={() => nextCard(true)}
              disabled={avancando}
              className="bg-[#4cb8c4] hover:bg-[#3da5b0] text-white px-5 py-3 rounded-full shadow-lg transition active:scale-95 w-full disabled:opacity-50"
            >
              {t("remembered")}
            </button>

          </div>

        )}
      </div>

    </div>

  );

}