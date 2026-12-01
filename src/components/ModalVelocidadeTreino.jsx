import { useEffect, useState } from "react";
import { Dialog } from "@headlessui/react";
import { Gauge, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { pararAudio } from "../utils/audioPlayer";

const VELOCIDADES_TTS = [0.75, 1.00, 1.25, 1.50];

// Mesmo contrato dos handlers de Configuracoes.jsx (handleSelecionarVelocidadeCardFrente/
// Verso) - action/campo no backend variam por lado, resto é idêntico.
const CONFIG_POR_LADO = {
    frente: { chaveStorage: "zaldemy_velocidade_card_frente", action: "atualizar_velocidade_card_frente", campo: "velocidade_card_frente" },
    verso: { chaveStorage: "zaldemy_velocidade_card_verso", action: "atualizar_velocidade_card_verso", campo: "velocidade_card_verso" },
};

function lerVelocidadeInicial(lado) {
    const valor = parseFloat(localStorage.getItem(CONFIG_POR_LADO[lado].chaveStorage));
    return Number.isFinite(valor) ? valor : 1.00;
}

// Controle rápido de velocidade (frente/verso) dentro do próprio treino -
// antes só dava pra ajustar saindo da tela e indo em Configurações,
// interrompendo a sessão de estudo. Self-contained (lê/grava sozinho, não
// recebe velocidade via prop) - o localStorage já está sincronizado com o
// servidor desde o login (ver sincronizarVelocidadesAudio em
// audioPlayer.js/AuthContext.jsx), então não precisa buscar nada ao abrir.
export default function ModalVelocidadeTreino({ aberto, aoFechar }) {
    const { t } = useTranslation();
    const API_URL = import.meta.env.VITE_API_URL;

    const [velocidadeFrente, setVelocidadeFrente] = useState(() => lerVelocidadeInicial("frente"));
    const [salvandoFrente, setSalvandoFrente] = useState(false);
    const [erroFrente, setErroFrente] = useState("");

    const [velocidadeVerso, setVelocidadeVerso] = useState(() => lerVelocidadeInicial("verso"));
    const [salvandoVerso, setSalvandoVerso] = useState(false);
    const [erroVerso, setErroVerso] = useState("");

    // Relê do localStorage sempre que o modal abre - cobre o caso de ter
    // sido mudado em Configurações (outra aba/sessão) desde a última vez
    // que esse componente montou.
    useEffect(() => {
        if (!aberto) return;
        pararAudio();
        setVelocidadeFrente(lerVelocidadeInicial("frente"));
        setVelocidadeVerso(lerVelocidadeInicial("verso"));
    }, [aberto]);

    async function selecionarVelocidade(lado, velocidade) {
        const { chaveStorage, action, campo } = CONFIG_POR_LADO[lado];
        const valorAtual = lado === "frente" ? velocidadeFrente : velocidadeVerso;
        const salvando = lado === "frente" ? salvandoFrente : salvandoVerso;
        if (velocidade === valorAtual || salvando) return;

        const setVelocidade = lado === "frente" ? setVelocidadeFrente : setVelocidadeVerso;
        const setSalvando = lado === "frente" ? setSalvandoFrente : setSalvandoVerso;
        const setErro = lado === "frente" ? setErroFrente : setErroVerso;

        const velocidadeAnterior = valorAtual;
        setVelocidade(velocidade);
        setErro("");
        setSalvando(true);

        try {
            const res = await fetch(`${API_URL}/controller/configuracoes.php`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": "Bearer " + localStorage.getItem("token")
                },
                body: JSON.stringify({ action, [campo]: velocidade })
            });

            const data = await res.json();

            if (!data.success) {
                setVelocidade(velocidadeAnterior);
                setErro(data.message || t("unexpected_error"));
            } else {
                localStorage.setItem(chaveStorage, String(velocidade));
            }
        } catch (error) {
            console.error("Erro ao salvar velocidade:", error);
            setVelocidade(velocidadeAnterior);
            setErro(t("server_connection_error"));
        } finally {
            setSalvando(false);
        }
    }

    function BlocoVelocidade({ lado, titulo, valor, salvando, erro }) {
        return (
            <div>
                <div className="flex items-center gap-2 mb-2">
                    <Gauge className="w-4 h-4 text-[#4cb8c4]" />
                    <span className="text-white text-sm">{titulo}</span>
                </div>
                <div className="grid grid-cols-4 gap-2">
                    {VELOCIDADES_TTS.map((velocidade) => {
                        const selecionada = valor === velocidade;
                        return (
                            <button
                                key={velocidade}
                                type="button"
                                disabled={salvando}
                                onClick={() => selecionarVelocidade(lado, velocidade)}
                                className={`rounded-lg border py-1.5 text-sm font-medium transition-colors disabled:opacity-60 ${
                                    selecionada
                                        ? "border-[#4cb8c4] bg-[#4cb8c4]/10 text-[#4cb8c4]"
                                        : "border-gray-700 bg-gray-900/40 text-gray-300 hover:bg-gray-700/40"
                                }`}
                            >
                                {velocidade}x
                            </button>
                        );
                    })}
                </div>
                {erro && <p className="text-red-400 text-xs mt-2">{erro}</p>}
            </div>
        );
    }

    return (
        <Dialog open={aberto} onClose={aoFechar} className="relative z-50">
            <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" />

            <div className="fixed inset-0 flex items-center justify-center p-4">
                <Dialog.Panel className="relative w-full max-w-sm rounded-2xl bg-gradient-to-br from-gray-900 to-gray-800 border border-gray-700 p-5 shadow-2xl">

                    <button
                        onClick={aoFechar}
                        className="absolute top-4 right-4 text-gray-400 hover:text-white transition-colors"
                    >
                        <X className="w-5 h-5" />
                    </button>

                    <div className="flex flex-col gap-4 mt-2">
                        <BlocoVelocidade
                            lado="frente"
                            titulo={t("flashcard_speed_front")}
                            valor={velocidadeFrente}
                            salvando={salvandoFrente}
                            erro={erroFrente}
                        />
                        <BlocoVelocidade
                            lado="verso"
                            titulo={t("flashcard_speed_back")}
                            valor={velocidadeVerso}
                            salvando={salvandoVerso}
                            erro={erroVerso}
                        />
                    </div>

                </Dialog.Panel>
            </div>
        </Dialog>
    );
}
