import { useState, useEffect, useRef } from 'react'
import { BrowserRouter, Routes, Route, useLocation, useNavigate, Navigate } from 'react-router-dom'
import { App as CapacitorApp } from '@capacitor/app'
import { GoogleOAuthProvider } from '@react-oauth/google';
import { AuthProvider, useAuth } from './context/AuthContext'
import { registerSW } from "virtual:pwa-register";
import { useTranslation } from "react-i18next";

import AuthGate from "./components/AuthGate";
import ModalConfirm from "./components/ModalConfirm";
import Login from './pages/Login'
import Cadastro from './pages/Cadastro'
import FrasesGeral from './pages/FrasesGeral'
import EsqueciSenha from './pages/EsqueciSenha'
import EscolherIdiomaNativo from './pages/EscolherIdiomaNativo'
import EscolherApelido from './pages/EscolherApelido'
import ListCategoria from './pages/listCategorias';
import EscolherIdiomaAprender from './pages/EscolherIdiomaAprender'
import EscolherNivel from './pages/EscolherNivel'
import EscolherCategoriasInteresse from './pages/EscolherCategoriasInteresse'
import AssinaturaSucesso from './pages/AssinaturaSucesso'
import AssinaturaCancelada from './pages/AssinaturaCancelada'
import Header from './includes/Header'
import ReferenciaUsuario from './pages/ReferenciaUsuário'
import OnboardingTutorial from './pages/OnboardingTutorial'
import AtivarNotificacoes from './pages/AtivarNotificacoes'
import Home from './pages/Home'
import Frases from './pages/Frases'
import Flashcards from './pages/Flashcards'
import Emparelhar from './pages/Emparelhar'
import TreinoIA from './pages/treinoIA'
import Perguntas from './pages/Perguntas'
import HistoricoPerguntas from './pages/HistoricoPerguntas'
import TraducaoReversa from './pages/TraducaoReversa'
import HistoricoTraducaoReversa from './pages/HistoricoTraducaoReversa'
import HistoricoFraseDoDia from './pages/HistoricoFraseDoDia'
import HistoricoAcessos from './pages/HistoricoAcessos'
import DigitarTexto from './pages/DigitarTexto'
import TreinoPalavras from './pages/TreinoPalavras'
import LeituraDigital from './pages/LeituraDigital'
import BookDetails from "./pages/BookDetails";
import VerificarEmail from './pages/VerificarEmail'
import EmailVerificado from './pages/EmailVerificado'
import RedefinirSenha from './pages/RedefinirSenha'
import EnglishVideos from './pages/EnglishVideos'
import MusicFlashcardFinder from './pages/MusicFlashcardFInder';
import ConnectionStatus from './components/ConnectionStatus'; // Novo componente
import AudioSpeedHintBalloon from './components/AudioSpeedHintBalloon';
import AudioLimitToast from './components/AudioLimitToast';
import FrasesLimitToast from './components/FrasesLimitToast';
import NivelUpToast from './components/NivelUpToast';
import UpdateAvailableBanner from './components/UpdateAvailableBanner';

import imgChapeuFormatura from "./assets/img/chapeu_formatura.png"
import PremiumPlan from './components/PremiumModal';
import Metricas from './pages/Metricas';
import DashboardAdmin from './pages/DashboardAdmin';
import DashboardAdminLogin from './pages/DashboardAdminLogin';
import Configuracoes from './pages/Configuracoes';
import ChuvaFrases from './pages/ChuvaFrases';
import Jogos from './pages/Jogos';
import TiroCerteiro from './pages/TiroCerteiro';
import TermosDeUso from './pages/TermosDeUso';
import PoliticaPrivacidade from './pages/PoliticaPrivacidade';
import ExclusaoDeConta from './pages/ExclusaoDeConta';
import Contato from './pages/Contato';
import Faq from './pages/Faq';
import Sobre from './pages/Sobre';
import LandingPage from './pages/LandingPage';
import DesktopBlockedNotice from './components/DesktopBlockedNotice';
import InstallPwaNotice from './components/InstallPwaNotice';
import { isMobileWeb, isStandaloneApp, isNativePlatform } from './utils/googleNativeAuth';
import { PLAY_STORE_URL } from './utils/links';

// Contexto de conexão
import { ConnectionProvider, useConnection } from './context/ConnectionContext';
import { initAnalytics, trackPageView } from './utils/analytics';

function PrivateRoute({ children }) {
  const { t } = useTranslation();
  const { user, loading } = useAuth();
  const { isOnline } = useConnection();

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

  if (!user) {
    // Se existe um token salvo, o usuário provavelmente acabou de autenticar
    // (login/cadastro) e o contexto ainda não terminou de carregar - mostra
    // loading em vez de mandar pra tela de login, evitando a piscada da tela
    // de login aparecendo por um instante antes do redirecionamento correto.
    if (localStorage.getItem("token")) {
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
    return <Navigate to="/login" replace />;
  }

  // Verifica conexão para rotas que precisam de internet
  const offlineRoutes = ['/home', '/flashcards', '/emparelhar']; // Rotas que funcionam offline
  if (!isOnline && !offlineRoutes.some(route => window.location.pathname.startsWith(route))) {
    return <ConnectionStatus />;
  }

  return children;
}

// Login/cadastro só ficam acessíveis no app instalado (nativo ou PWA em modo
// standalone). No navegador desktop mostramos um aviso; no navegador do
// celular (ainda não instalado), a tela de instalação da PWA.
function MobileOnlyRoute({ children }) {
  // Em desenvolvimento local (npm run dev) libera o acesso via desktop pra
  // permitir testar sem precisar de celular/PWA instalado - nunca afeta a
  // build de produção (import.meta.env.DEV é sempre false lá), e não vale
  // pelo celular (ex: acessando o localhost pela mesma rede), que deve
  // continuar vendo o fluxo normal de instalação do PWA.
  if (import.meta.env.DEV && !isMobileWeb()) {
    return children;
  }

  if (isStandaloneApp()) {
    return children;
  }
  if (isMobileWeb()) {
    return <InstallPwaNotice />;
  }
  return <DesktopBlockedNotice />;
}

function Layout({ titulo, setTitulo }) {
  const location = useLocation()
  const navigate = useNavigate()
  const { user, loading } = useAuth()
  const { isOnline } = useConnection()

  const rotasComHeader = new Set([
    '/home',
    '/metricas',
    '/listcategorias'
  ])

  const mostrarHeader = rotasComHeader.has(location.pathname)

  useEffect(() => {
    initAnalytics()
  }, [])

  // Botão físico/gesto de voltar do Android - sem esse listener, o
  // Capacitor cai no comportamento padrão (fecha o app direto, mesmo tendo
  // pra onde "voltar" dentro do app) - bug real reportado: tocar em voltar
  // saía do app em vez de navegar. Usa location.pathname (não locationRef)
  // de propósito: precisa ler sempre o valor mais atual no momento do
  // toque, não o de quando o listener foi registrado.
  const locationRef = useRef(location);
  useEffect(() => {
    locationRef.current = location;
  }, [location]);

  useEffect(() => {
    if (!isNativePlatform()) return;

    const listenerPromise = CapacitorApp.addListener('backButton', () => {
      if (locationRef.current.pathname === '/home') {
        CapacitorApp.exitApp();
      } else {
        navigate('/home');
      }
    });

    return () => {
      listenerPromise.then((listener) => listener.remove());
    };
  }, [navigate]);

  useEffect(() => {
    trackPageView(location.pathname)
  }, [location.pathname])

  return (
    <>
      <UpdateAvailableBanner />
      {/* Indicador de status de conexão */}
      <ConnectionStatus />
      <AudioSpeedHintBalloon />
      <AudioLimitToast />
      <FrasesLimitToast />
      <NivelUpToast />

      {/* Quando o Header aparece (Home/Métricas/Admin/ListCategorias), ele e a
          página viram irmãos num container de altura real (h-dvh flex-col) -
          sem isso, uma página com root h-dvh (ex: Home.jsx) reivindicava
          100% da altura da TELA pra si mesma, além da altura que o Header
          (acima dela) já ocupava, sempre estourando o viewport pela altura
          exata do Header (bug real: cortava a barra de ícones de baixo da
          Home sempre que o Header crescia um pouco). "contents" faz os dois
          wrappers não participarem do layout quando não há Header (a grande
          maioria das rotas), preservando o comportamento de sempre. */}
      <div className={mostrarHeader ? "h-dvh flex flex-col" : "contents"}>
        {mostrarHeader && <Header titulo={titulo} />}
        <div className={mostrarHeader ? "flex-1 min-h-0" : "contents"}>
      <Routes>
        <Route path="/" element={isStandaloneApp() ? <Login setTitulo={setTitulo} /> : <LandingPage />} />
        <Route path="/login" element={<MobileOnlyRoute><Login setTitulo={setTitulo} /></MobileOnlyRoute>} />

        <Route path="/cadastrar" element={<MobileOnlyRoute><Cadastro setTitulo={setTitulo} /></MobileOnlyRoute>} />
        <Route path="/esquecisenha" element={<EsqueciSenha setTitulo={setTitulo} />} />

        <Route
          path="/escolherapelido"
          element={
            <PrivateRoute>
              <EscolherApelido />
            </PrivateRoute>
          }
        />

        <Route
          path="/escolheridioma"
          element={
            <PrivateRoute>
              <EscolherIdiomaNativo user={user} />
            </PrivateRoute>
          }
        />

        <Route
          path="/escolheridiomaaprender"
          element={
            <PrivateRoute>
              <EscolherIdiomaAprender user={user} />
            </PrivateRoute>
          }
        />

        <Route
          path="/escolhernivel"
          element={
            <PrivateRoute>
              <EscolherNivel user={user} />
            </PrivateRoute>
          }
        />

        <Route
          path="/escolhercategorias"
          element={
            <PrivateRoute>
              <EscolherCategoriasInteresse user={user} />
            </PrivateRoute>
          }
        />

        <Route
          path="/referenciausuario"
          element={
            <PrivateRoute>
              <ReferenciaUsuario setTitulo={setTitulo} />
            </PrivateRoute>
          }
        />

        <Route
          path="/onboarding-tutorial"
          element={
            <PrivateRoute>
              <OnboardingTutorial />
            </PrivateRoute>
          }
        />

        <Route
          path="/ativar-notificacoes"
          element={
            <PrivateRoute>
              <AtivarNotificacoes />
            </PrivateRoute>
          }
        />

        <Route
          path="/home"
          element={
            <PrivateRoute>
              <Home setTitulo={setTitulo} />
            </PrivateRoute>
          }
        />

        <Route
          path="/assinatura/sucesso"
          element={
            <PrivateRoute>
              <AssinaturaSucesso />
            </PrivateRoute>
          }
        />

        <Route
          path="/assinatura/cancelado"
          element={
            <PrivateRoute>
              <AssinaturaCancelada />
            </PrivateRoute>
          }
        />

        <Route
          path="/frases/:id"
          element={
            <PrivateRoute>
              <Frases />
            </PrivateRoute>
          }
        />

        <Route
          path="/jogos"
          element={
            <PrivateRoute>
              <Jogos />
            </PrivateRoute>
          }
        />

        <Route
          path="/chuvadefrases"
          element={
            <PrivateRoute>
              <ChuvaFrases />
            </PrivateRoute>
          }
        />

        <Route
          path="/tirocerteiro"
          element={
            <PrivateRoute>
              <TiroCerteiro />
            </PrivateRoute>
          }
        />

        <Route
          path="/flashcards/:id/:mode"
          element={
            <PrivateRoute>
              <Flashcards />
            </PrivateRoute>
          }
        />

        <Route
          path="/emparelhar/:id/:mode"
          element={
            <PrivateRoute>
              <Emparelhar />
            </PrivateRoute>
          }
        />

        <Route
          path="/treinoia"
          element={
            <PrivateRoute>
              <TreinoIA />
            </PrivateRoute>
          }
        />

        <Route
          path="/treinoia/historico"
          element={
            <PrivateRoute>
              <HistoricoFraseDoDia />
            </PrivateRoute>
          }
        />

        <Route
          path="/perguntasia"
          element={
            <PrivateRoute>
              <Perguntas />
            </PrivateRoute>
          }
        />

        <Route
          path="/perguntasia/historico"
          element={
            <PrivateRoute>
              <HistoricoPerguntas />
            </PrivateRoute>
          }
        />

        <Route
          path="/traducaoreversa"
          element={
            <PrivateRoute>
              <TraducaoReversa />
            </PrivateRoute>
          }
        />

        <Route
          path="/traducaoreversa/historico"
          element={
            <PrivateRoute>
              <HistoricoTraducaoReversa />
            </PrivateRoute>
          }
        />

        <Route
          path="/configuracoes/acessos"
          element={
            <PrivateRoute>
              <HistoricoAcessos />
            </PrivateRoute>
          }
        />

        <Route
          path="/digitartexto/:id/:mode"
          element={
            <PrivateRoute>
              <DigitarTexto />
            </PrivateRoute>
          }
        />

        <Route
          path="/treinopalavras/:id/:mode"
          element={
            <PrivateRoute>
              <TreinoPalavras />
            </PrivateRoute>
          }
        />

        <Route
          path="/leituradigital"
          element={
            <PrivateRoute>
              <LeituraDigital />
            </PrivateRoute>
          }
        />

        <Route
          path="/book/:id"
          element={
            <PrivateRoute>
              <BookDetails />
            </PrivateRoute>
          }
        />

        <Route
          path="/listcategorias"
          element={
            <PrivateRoute>
              <ListCategoria />
            </PrivateRoute>
          }
        />

        <Route
          path="/frasesgeral/:id"
          element={
            <PrivateRoute>
              <FrasesGeral />
            </PrivateRoute>
          }
        />

        <Route
          path="/metricas"
          element={
            <PrivateRoute>
              <Metricas />
            </PrivateRoute>
          }
        />

        {/* Login/2FA próprio do dashboard, independente da conta do app
            de propósito - por isso SEM PrivateRoute aqui (não exige estar
            logado no Zaldemy pra acessar nenhuma das duas rotas). */}
        <Route path="/dashboard-admin-login" element={<DashboardAdminLogin />} />
        <Route path="/dashboard-admin" element={<DashboardAdmin />} />

        <Route
          path="/configuracoes"
          element={
            <PrivateRoute>
              <Configuracoes />
            </PrivateRoute>
          }
        />

        <Route
          path="/musicflashcardfInder"
          element={
            <PrivateRoute>
              <MusicFlashcardFinder />
            </PrivateRoute>
          }
        />

        <Route path="/verificaremail" element={<VerificarEmail />} />
        <Route path="/premiumplan" element={<PremiumPlan />} />
        <Route path="/emailverificado" element={<EmailVerificado />} />
        <Route path="/redefinirsenha" element={<RedefinirSenha />} />
        <Route path="/termosdeuso" element={<TermosDeUso />} />
        <Route path="/politicaprivacidade" element={<PoliticaPrivacidade />} />
        <Route path="/exclusaodeconta" element={<ExclusaoDeConta />} />
        <Route path="/contato" element={<Contato />} />
        <Route path="/faq" element={<Faq />} />
        <Route path="/sobre" element={<Sobre />} />
        <Route path="/videos" element={<EnglishVideos query="english listening practice" />} />
      </Routes>
        </div>
      </div>
    </>
  )
}

function App() {
  const { t } = useTranslation();
  const containerRef = useRef(null);
  const [hasOverflow, setHasOverflow] = useState(false);
  const [titulo, setTitulo] = useState('')
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const updateSWRef = useRef(null);

  function confirmarAtualizacao() {
    setShowUpdateModal(false);
    updateSWRef.current?.(true);
  }

  // Quem abre o site a partir de um link no Instagram (bio, story, anúncio)
  // navega dentro do navegador embutido do app do Instagram, identificável
  // pelo user agent. No Android já existe app nativo - manda direto pra
  // Play Store em vez de deixar a pessoa passar pelo site/PWA. No iOS não
  // existe app nativo, então não tem pra onde mandar: fica na página normal.
  useEffect(() => {
    if (isNativePlatform()) return;

    const ua = navigator.userAgent;
    const vemDoInstagram = /Instagram/i.test(ua);
    const isAndroid = /Android/i.test(ua);

    if (vemDoInstagram && isAndroid) {
      window.location.href = PLAY_STORE_URL;
    }
  }, []);

  useEffect(() => {
    // Esse aviso é especificamente pra PWA/site (nova versão publicada no
    // Vercel) - no app nativo (Capacitor) os assets são empacotados dentro
    // do próprio APK/AAB, atualização acontece só via Play Store, nunca por
    // Service Worker. Sem essa checagem, o modal "nova versão disponível"
    // aparecia dentro do app nativo sem nenhuma atualização real pra
    // aplicar (bug real reportado: modal insistindo em aparecer no app).
    if (isNativePlatform()) return;

    // Com registerType "prompt" (vite.config.js), o service worker novo só é
    // ativado quando updateSW() é chamado - só recarrega se o usuário
    // confirmar, e nunca sozinho no meio de alguma ação em andamento.
    const updateSW = registerSW({
      onNeedRefresh() {
        console.log("Nova versão disponível");
        setShowUpdateModal(true);
      },
      onOfflineReady() {
        console.log("App pronto para offline");
      }
    });
    updateSWRef.current = updateSW;

    // Por padrão o service worker só checa por versão nova no registro
    // inicial - num PWA instalado, que a maior parte do tempo é só
    // retomado do segundo plano (não recarregado), isso podia deixar
    // alguém preso numa versão antiga por dias sem nunca ver o aviso de
    // atualização, precisando limpar o cache manualmente. Reforça a
    // checagem toda vez que o app volta pro primeiro plano, além de uma
    // verificação periódica de segurança pra quem nunca sai do app.
    function verificarAtualizacao() {
      navigator.serviceWorker?.getRegistration().then((reg) => reg?.update());
    }

    function aoVoltarParaPrimeiroPlano() {
      if (document.visibilityState === "visible") {
        verificarAtualizacao();
      }
    }

    document.addEventListener("visibilitychange", aoVoltarParaPrimeiroPlano);
    const intervalo = setInterval(verificarAtualizacao, 60 * 60 * 1000);

    return () => {
      document.removeEventListener("visibilitychange", aoVoltarParaPrimeiroPlano);
      clearInterval(intervalo);
    };
  }, []);

  return (
    <GoogleOAuthProvider clientId="1055075063152-tkobce7c2j9eq1t4doi0419votjlemis.apps.googleusercontent.com">
      <ConnectionProvider>
        <AuthProvider>
          <BrowserRouter>
            <AuthGate>
              <Layout titulo={titulo} setTitulo={setTitulo} />
            </AuthGate>
          </BrowserRouter>
        </AuthProvider>
      </ConnectionProvider>
      <ModalConfirm
        openModalConfirm={showUpdateModal}
        setOpenModalConfirm={setShowUpdateModal}
        msg={t("new_version_available_confirm")}
        onConfirm={confirmarAtualizacao}
      />
    </GoogleOAuthProvider>
  )
}

export default App