import { useTranslation } from "react-i18next";
import HintBalloon from "./HintBalloon";

// Dica contextual apontando pro 1º card de categoria da Home, avisando que
// dá pra pressionar e segurar um card pra selecionar várias categorias e
// treinar o conteúdo combinado delas (ver modoSelecao em Home.jsx) - sem
// isso, essa funcionalidade não tinha nenhuma pista visual, só quem já
// soubesse do recurso descobriria sem querer.
export default function MultiCategoriaHintBalloon({ aoMudarVisibilidade }) {
    const { t } = useTranslation();

    return (
        <HintBalloon storageKey="zaldemy_dica_multi_categoria_exibida" fecharAoInteragir aoMudarVisibilidade={aoMudarVisibilidade}>
            {t("multi_category_select_hint")}
        </HintBalloon>
    );
}
