/** Estrutura do painel: um arquivo por tela e casca sem implementação monolítica. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)));
const COMPONENTS = path.join(ROOT, "components");

const SCREENS = [
  "hoje-view.tsx",
  "aulas-view.tsx",
  "professores-view.tsx",
  "alunos-view.tsx",
  "pacotes-view.tsx",
  "produtos-view.tsx",
  "caixa-view.tsx",
  "lembretes-view.tsx",
  "messages-view.tsx",
  "settings-view.tsx",
  "plano-view.tsx",
  "login-view.tsx",
  "ui.tsx",
] as const;

test("cada tela do painel vive em components/", () => {
  for (const file of SCREENS) {
    const full = path.join(COMPONENTS, file);
    assert.ok(fs.existsSync(full), `faltando ${file}`);
    const src = fs.readFileSync(full, "utf8");
    assert.ok(src.includes("export function"), `${file} deve exportar um componente`);
  }
});

test("app.tsx é casca de navegação e importa as telas", () => {
  const app = fs.readFileSync(path.join(ROOT, "app.tsx"), "utf8");
  assert.ok(app.includes("HojeView"));
  assert.ok(app.includes("AulasView"));
  assert.ok(app.includes("ProfessoresView"));
  assert.ok(app.includes("AlunosView"));
  assert.ok(app.includes("PacotesView"));
  assert.ok(app.includes("ProdutosView"));
  assert.ok(app.includes("CaixaView"));
  assert.ok(app.includes("LembretesView"));
  assert.ok(app.includes("MessagesView"));
  assert.ok(app.includes("SettingsView"));
  assert.ok(app.includes("MAIS_NAV") || app.includes("Mais"));
  assert.ok(!app.includes("function Hoje("), "Hoje não deve ficar embutido no app");
  assert.ok(!app.includes("function AulasTab"), "AulasTab não deve ficar embutido no app");
  assert.ok(!app.includes("function AlunosTab"), "AlunosTab não deve ficar embutido no app");
  assert.ok(!app.includes("function CaixaTab"), "CaixaTab não deve ficar embutido no app");
  assert.ok(app.split("\n").length < 200, "app.tsx deve permanecer enxuto como casca");
});

test("primitivas compartilhadas cobrem estados de tela", () => {
  const ui = fs.readFileSync(path.join(COMPONENTS, "ui.tsx"), "utf8");
  for (const name of ["EmptyState", "ErrorState", "SkeletonList", "ScreenHeader", "Card"]) {
    assert.ok(ui.includes(`function ${name}`), `ui.tsx deve exportar ${name}`);
  }
});

test("login mostra marca, recuperação e modos PIN/conta", () => {
  const login = fs.readFileSync(path.join(COMPONENTS, "login-view.tsx"), "utf8");
  assert.ok(login.includes("facin"));
  assert.ok(login.includes("Esqueci a senha") || login.includes("recuper"));
  assert.ok(login.includes("PIN"));
  assert.ok(login.includes("Conta"));
});

test("landing pública traz imagem e dados do negócio", () => {
  const landing = fs.readFileSync(path.join(ROOT, "public", "landing.tsx"), "utf8");
  assert.ok(landing.includes("backgroundImage") || landing.includes("HERO_IMG") || landing.includes("unsplash"));
  assert.ok(landing.includes("endereco") || landing.includes("Endereço"));
  assert.ok(landing.includes("horarios") || landing.includes("Horários"));
});

test("menu Mais lista professores, produtos e pacotes", () => {
  const format = fs.readFileSync(path.join(ROOT, "lib", "format.ts"), "utf8");
  assert.ok(format.includes('"professores"'));
  assert.ok(format.includes('"produtos"'));
  assert.ok(format.includes('"pacotes"'));
  assert.ok(format.includes("MAIS_NAV"));
  assert.ok(format.includes("MAIN_NAV"));
});

test("plano: tela no Mais, aviso na casca e sem preço no painel", () => {
  const format = fs.readFileSync(path.join(ROOT, "lib", "format.ts"), "utf8");
  assert.ok(format.includes('"plano"'));
  const app = fs.readFileSync(path.join(ROOT, "app.tsx"), "utf8");
  assert.ok(app.includes("PlanoView"));
  assert.ok(app.includes("avisoDoPlano"));
  const view = fs.readFileSync(path.join(COMPONENTS, "plano-view.tsx"), "utf8");
  const lib = fs.readFileSync(path.join(ROOT, "lib", "plano.ts"), "utf8");
  for (const src of [view, lib]) {
    assert.ok(!/R\$|\/m[eê]s\b|cobran[cç]a autom[aá]tica ativa/i.test(src.replace(/Nada é cobrado automaticamente/g, "")), "painel não mostra preço");
    assert.ok(!src.includes("\u2014"), "sem travessão longo");
  }
});

test("plano: linha da marca nas três telas públicas, só quando marca_facin", () => {
  for (const file of ["landing.tsx", "vitrine.tsx", "agendar.tsx"]) {
    const src = fs.readFileSync(path.join(ROOT, "public", file), "utf8");
    assert.ok(src.includes("<LinhaMarca visivel={marca}"), `${file} deve mostrar a linha da marca`);
    assert.ok(src.includes("marca_facin"), `${file} deve ler marca_facin`);
    assert.ok(!src.includes("\u2014"), `${file} sem travessão longo`);
  }
  const marca = fs.readFileSync(path.join(ROOT, "public", "marca.tsx"), "utf8");
  assert.ok(marca.includes("Aula reservada com o facin"));
  assert.ok(marca.includes("visivel !== true"));
});
