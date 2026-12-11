/** Linha da marca facin nas páginas públicas. Só aparece no plano grátis. */

export const LINHA_MARCA = "Aula reservada com o facin";

export function LinhaMarca(props: { visivel: boolean | null }) {
  if (props.visivel !== true) return null;
  return (
    <p class="marca-facin">
      Aula reservada com o{" "}
      <a href="https://estudio.facin.app" target="_blank" rel="noreferrer">facin</a>
    </p>
  );
}
