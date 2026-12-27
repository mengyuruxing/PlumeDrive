[简体中文](./README.md) · [繁體中文](./README.zh-TW.md) · [English](./README.en.md) · [日本語](./README.ja.md) · [한국어](./README.ko.md) · [Español](./README.es.md) · [Français](./README.fr.md) · [Deutsch](./README.de.md) · [Русский](./README.ru.md) · [Português (Brasil)](./README.pt-BR.md)

# PlumeDrive 🪶

> **Suas nuvens, num único comando.** Plataforma open source de login agregado em várias nuvens, análise de links compartilhados com download em alta velocidade e área de trabalho de IA nativa via MCP.

O PlumeDrive é um aplicativo de desktop / serviço **local-first** e totalmente open source (**AGPL-3.0-or-later**):
- **Recria e melhora o fluxo de trabalho multinuvem do PanTools**: uma só interface para gerenciar várias nuvens e várias contas, salvar links em lote, pesquisar entre contas e monitorar links com salvamento automático, além de um servidor MCP padrão embutido para a IA usar com um clique.
- **Porta o motor de análise e download do projeto open source YunX (雲析)**: suporta analisar links de compartilhamento do Quark, UC, Xunlei, Baidu, Alipan, 123, 115, Tianyi Cloud (189), 139 (HeCaiYun), Lanzou, iLanzou, Guangya, Google Drive, OneDrive e mais (algoritmos portados de [CYQawa/YunX](https://github.com/CYQawa/YunX) e [tidain/YunX-Desktop](https://github.com/tidain/YunX-Desktop)), combinados com nosso próprio motor de download multithread em segmentos Range com retomada para gravar os arquivos direto no seu disco local. Links diretos HTTP/HTTPS comuns também têm nome, tamanho e suporte a retomada reconhecidos automaticamente antes do download direto.
- **Experiência de login «sem precisar apertar F12 na mão»** (versão desktop Electron): clique em «Login web» para abrir a **página oficial de login** da nuvem. Depois de escanear um QR ou entrar com a conta, o programa captura os cookies sozinho, valida com o servidor e guarda criptografado. Também aceita **login por QR code dentro da própria interface**, login por redirecionamento OAuth, colagem manual de Cookie/Token e ponte com um [OpenList](https://github.com/OpenListTeam/OpenList) local (trazendo direto os mais de 40 armazenamentos já montados no OpenList).
- **Visual dinâmico de vidro fosco estilo Apple**: várias camadas de material translúcido fosco, luz ambiente fluida, bordas com refração de brilho interno, granulação fina, física de movimento com mola estilo Apple e entrada em ondas com GSAP, com temas claro/escuro e várias paletas de cores Aurora.
- **Interface e documentação em dez idiomas**: a interface tem chinês simplificado, chinês tradicional, inglês, japonês, coreano, espanhol, francês, alemão, russo e português do Brasil. Muda com um clique em «Extensões e configurações» → «Idioma da interface», fica salvo automaticamente (e sincroniza com o menu da bandeja do sistema, as janelas de diálogo do sistema e as janelas integradas de login).
- **Verificação online de atualização e atualização num clique**: a página «Extensões e configurações» tem um cartão de versão e atualização online que consulta os Releases oficiais no GitHub. Na versão portátil de Windows, depois de conferir o SHA-256, ela faz backup automático da versão anterior, troca os arquivos do programa com um clique e reinicia para terminar (contas, configurações e arquivos baixados continuam intactos). No modo código-fonte / Web ela só mostra orientação de `git pull` e nunca sobrescreve a pasta do código-fonte.

## Vídeo promocional

[![Capa do vídeo promocional do PlumeDrive](docs/assets/promo-cover.jpg)](https://www.bilibili.com/video/BV1xjSYz5EMm)

> 📺 Vídeo vertical no Bilibili (35 s, em chinês): [Fiz uma ferramentinha open source para a IA baixar arquivos da nuvem sozinha, sem eu precisar ficar arrastando na mão](https://www.bilibili.com/video/BV1xjSYz5EMm).
> Na tela, a lista de arquivos é dado de exemplo, os downloads são testes reais feitos localmente e a conversa com a IA é ilustrativa. A voz foi sintetizada por clonagem zero-shot com IndexTTS2 usando a voz open source «大肥魚 MeloTTS» como base (尹紫鹭幻想社 / CC BY-NC 4.0, apenas uso não comercial).

## Participe com a gente

Venha construir junto! Este é um projeto open source **movido pela comunidade**: Issues, PRs, documentação, testes e amostras de regressão de plataforma valem o mesmo:

- 🐞 **Relatar bug / falha na análise de links / sugerir função**: use os modelos em [Issues](https://github.com/mengyuruxing/PlumeDrive/issues/new/choose) (⚠️ por favor oculte dados sensíveis — não poste Cookie, Token nem senha de verdade);
- 💬 **Perguntas, exemplos de config, enquetes e ideias**: venha para o [Discussions](https://github.com/mengyuruxing/PlumeDrive/discussions);
- 🗺️ **O que vem por aí**: veja o [ROADMAP.md](./ROADMAP.md) (tarefas marcadas `good first issue` / `help wanted` são ótimas para quem está contribuindo pela primeira vez);
- 🤝 **Antes de abrir um PR**: leia [CONTRIBUTING.md](./CONTRIBUTING.md) (ambiente de desenvolvimento, como adicionar nova nuvem, estrutura do código e licença);
- 🔒 **Modelo de colaboração e limites de permissão**: o projeto segue a **responsabilidade dos mantenedores** — contribuições externas entram por Issues, Discussions e Fork + PR. Só os mantenedores têm permissão de escrita no repositório e poder de decisão sobre merges. A branch `main` tem proteção ligada (PR obrigatório, aprovação de mantenedor obrigatória, proibido force-push e exclusão). Veja [GOVERNANCE.md](./GOVERNANCE.md);
- 🛡️ **Vulnerabilidades de segurança**: relate em particular conforme o [SECURITY.md](./SECURITY.md), sem abrir Issue pública;
- 📜 **Código de conduta da comunidade**: [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md).

## Para usar com IA (MCP)

Abra a página «Integração IA · MCP» e ligue o serviço MCP (padrão `http://127.0.0.1:18923/mcp`):
1. Clique em **«Gravar config global do OpenCode em 1 clique»** (faz merge no formato oficial OpenCode V2 `mcp.servers` dentro de `~/.config/opencode/opencode.json`, desliga OAuth, expõe as ferramentas direto e faz backup automático do arquivo original). **O OpenCode recarrega a config a quente sozinho, sem precisar reiniciar**: digite `/mcps` ou `/reload` na sessão para ver o status da conexão;
2. Ou mude para a aba OpenCode (stdio), Claude (`type: "http"`) ou Cursor e copie manualmente o JSON no formato correspondente para o arquivo de config de cada cliente.
3. **Não precisa escrever prompt na mão**: no handshake o serviço MCP entrega automaticamente à IA regras concisas de roteamento e limites pelo campo padrão `instructions` (distinguir «baixar neste computador» de «salvar em uma nuvem», chamar primeiro `parse_share` para obter `parseId`, omitir `targetDir` usa a pasta padrão de downloads, não pedir Cookie ao usuário etc.). Os detalhes dos parâmetros estão na `description` de cada ferramenta.

Ferramentas que a IA pode chamar (**12**, com prefixo automático `plumedrive_`, agrupadas por uso):
- **Contas e análise**: `list_accounts` (com `includeProviders=true` também retorna nuvens compatíveis, recursos e quantidade de contas) · `parse_share` (analisa links ou texto de compartilhamento e retorna arquivos e `parseId`; com `mode="detect"` apenas detecta links, ímãs e códigos de acesso) · `list_share_folder`;
- **Baixar neste computador**: `download_share_to_local` (baixa arquivos compartilhados para o disco local, expande pastas recursivamente e retorna caminhos locais) · `download_direct` (baixa links diretos HTTP/HTTPS localmente) · `download_drive_files` (baixa arquivos de uma nuvem conectada localmente);
- **Salvar em uma nuvem (sem download local)**: `save_share_to_cloud` (salva arquivos compartilhados em uma pasta de uma conta de nuvem conectada);
- **Explorar e pesquisar sua nuvem**: `list_drive_files` · `search_drive_files`;
- **Tarefas e login**: `get_download_tasks` · `control_download_task` · `get_account_help`.

> A superfície de ferramentas foi reduzida de 14 para 12: `detect_links` foi incorporado a `parse_share(mode="detect")`, `list_providers` a `list_accounts(includeProviders=true)`, e `download_share` / `save_share` foram renomeados para `download_share_to_local` / `save_share_to_cloud` para deixar clara a diferença entre «baixar localmente» e «salvar em uma nuvem». Os nomes antigos continuam como aliases de compatibilidade ocultos (mantendo os formatos antigos de resposta), mas não aparecem mais em `tools/list`.

## Baixar e instalar (versão portátil para Windows)

Não quer configurar ambiente de desenvolvimento? Baixe direto o `PlumeDrive-x.x.x-Windows-x64-Portable.zip` mais recente na **[página de Releases](https://github.com/mengyuruxing/PlumeDrive/releases/latest)**:

1. Extraia tudo para qualquer pasta e dê duplo clique em **`PlumeDrive\PlumeDrive.exe`** para abrir (não precisa instalar Node.js nem nenhum runtime);
2. Na primeira abertura, se aparecer o aviso do Windows SmartScreen «O Windows protegeu o seu PC», clique em «Mais informações» → «Executar mesmo assim» (aviso normal para build 100 % local offline sem certificado comercial de assinatura de código);
3. As contas de nuvens conectadas ficam criptografadas por padrão na pasta `%APPDATA%\PlumeDrive 云羽` do sistema. No canto inferior esquerdo, «Local padrão de downloads → Modificar» permite escolher onde os arquivos são salvos;
4. **Atualização online**: em «Extensões e configurações» → «Versão e atualização online» clique em «Verificar atualizações» e, se houver versão nova, em «Atualizar para vX.Y.Z em 1 clique» e confirme. O programa baixa sozinho o pacote portátil oficial, obrigatoriamente confere o hash SHA-256 publicado no GitHub Releases, salva a versão antiga numa subpasta `update-backup-*` dentro da pasta de dados, depois fecha, substitui `PlumeDrive.exe` e `resources` e reinicia automaticamente. A base de contas (`vault.json` / `.vault-key`), as configurações e a pasta de downloads nunca são alterados em nenhuma etapa;
5. Se você roda pelo código-fonte ou por `pnpm start`, verificar atualizações só informa a versão mais recente e orienta a usar `git pull` ou ir até Releases — nunca sobrescreve o código com o pacote portátil;
6. A versão portátil aceita o argumento opcional de execução `--plume-user-data-dir=<pasta>` para usar uma pasta de dados separada (útil para rodar várias instâncias isoladas ou fazer testes).

## Começo rápido (desenvolvimento pelo código-fonte)

Requisitos: Node.js ≥ 22.19 (recomendado 24), pnpm ≥ 10.26 (recomendado 12; o repositório já declara `>=10.26.0` em `engines.pnpm` e configura `allowBuilds`).

```bash
pnpm install
# Sobe juntos o núcleo do backend (127.0.0.1:8787) e o servidor de dev do Vite (127.0.0.1:5173)
pnpm dev
# Abra http://127.0.0.1:5173 no navegador
```

### Versão desktop (Electron)

O jeito mais simples — **dê duplo clique em `启动云羽桌面版.cmd`** na raiz do repositório, ou execute:

```bash
pnpm desktop
```

Ele detecta sozinho se falta algum artefato de build (se faltar, roda `pnpm build` antes) e abre a janela de desktop (fechar a janela minimiza para a bandeja do sistema; botão direito no ícone da bandeja encerra o programa).

**Empacotar a versão portátil (build 100 % local offline, sem baixar ferramentas de assinatura)**:

```bash
pnpm dist
# Resultados:
#   release/PlumeDrive/PlumeDrive.exe                        — pasta portátil pronta para executar
#   release/PlumeDrive-0.3.2-Windows-x64-Portable.zip        — zip pronto para distribuir para outras pessoas

# Build numa pasta de saída isolada (não fecha nem sobrescreve o PlumeDrive rodando em release\):
node scripts/build-portable.mjs --out D:\Temp\plume-portable-test
```

> Se a sua rede apresentar erro de verificação de certificado ao baixar os binários do Electron do GitHub ou acessar APIs das nuvens (proxy corporativo / certificado raiz de antivírus), defina a variável de ambiente do sistema `NODE_USE_SYSTEM_CA=1` e tente de novo.

## Testes e regressão do motor de download

```bash
pnpm check              # Checagem completa: tipagem de todo o repositório + testes unitários (recomendado antes de PR)
pnpm typecheck          # Só checagem de tipos TypeScript
pnpm test               # Testes unitários Vitest: hash Range multithread, reconhecimento de códigos de acesso, criptografia Vault, vetores oficiais de assinatura 123, atualizador online, relatório de progresso, guarda de versão, dicionários i18n e guarda de README etc.
pnpm build              # Compila frontend, núcleo backend em arquivo único e casca desktop
pnpm test:downloads     # Empacota o core antes e roda todos os cenários de download isolados (não toca na sua base real de contas nem nas pastas padrão)
```

`pnpm test:downloads` cobre: conferência byte a byte de SHA-256 nos segmentos Range multithread, renomeação automática `(1)` em caso de nome repetido, uso da pasta padrão quando `targetDir` não é passado (caminhos em chinês), fallback para fluxo único quando o servidor não aceita Range, nomes de arquivo em chinês e com caracteres especiais, pausa gerando `.plume.json` e retomada até o hash bater, cancelamento e nova tentativa após falha, teto de tarefas simultâneas, criação e autenticação de contas em serviços WebDAV / OpenList locais, navegação em pastas e download recursivo preservando a hierarquia, Alipan (análise de link + código de acesso + subpastas + download + salvar + verificação de conta + login colando Cookie + normalização de targetDir=0), Tianyi Cloud (código de compartilhamento / código de acesso + controle antirisco de login + aviso claro ao baixar compartilhamento), Google Drive (análise de pasta + subpastas + metadados HEAD de arquivo único), OneDrive (links curtos 1drv.ms + subpastas + verificação de download) e mocks sintéticos offline de links diretos; além disso executa chamadas reais MCP Streamable HTTP para `download_direct` / `download_drive_files` / `get_download_tasks` / `control_download_task` verificando que `localPath` é retornado.

> `pnpm test:downloads` roda `node scripts/bundle-core.mjs` automaticamente primeiro (dá para rodar `pnpm build:bundle` separado também); só usa a cópia antiga em `release/` se você definir `PLUME_SUITE_USE_PORTABLE=1`.
> As APIs das nuvens novas são testadas injetando via `setHttpContext` mapas de fetch para mocks locais: não acessam os servidores reais de Alipan, Tianyi, Google Drive ou OneDrive nem precisam de contas, Cookies ou Tokens de verdade.
> A instalação das dependências usa o `allowBuilds` do pnpm 12 (veja `pnpm-workspace.yaml`): basta rodar `pnpm install` / `pnpm check` / `pnpm test:downloads` direto, sem precisar de `--config.verify-deps-before-run=false`.

## Segurança e conformidade

- **Credenciais criptografadas localmente**: cookies e tokens das contas são criptografados com AES-256-GCM e salvos na pasta de dados local (no desktop usa `safeStorage` do sistema preferencialmente), nunca são enviados a servidores de terceiros. Na interface e nos logs só aparecem versões mascaradas.
- **Escuta apenas no loopback local**: por padrão o serviço fica preso a `127.0.0.1` e valida o cabeçalho Host contra DNS Rebinding; a porta MCP aceita proteção opcional por Bearer Token.
- **Links diretos recusam endereços internos por padrão**: análise e download de links diretos (incluindo `/api/download/url`, `download_direct` do MCP, download de link compartilhado direto e redirecionamentos hop a hop do downloader) recusam por padrão `127.0.0.1`, endereços de LAN, link-local, metadados de nuvem e formas IPv4-mapped IPv6 como `[::ffff:7f00:1]`. Só libera NAS / endereços locais depois que você liga manualmente «Permitir links diretos para endereços privados» em «Extensões e configurações». A resposta de sondagem é cancelada após ler no máximo 2 KB e páginas web (HTML) nunca são tratadas como arquivo. Nomes de host só são conferidos literalmente, sem resolver DNS — por isso DNS apontando para IP interno (ex.: `127.0.0.1.sslip.io` ou rebinding) continua sendo um risco residual conhecido; mantenha os serviços locais escutando só no loopback.
- **Não burla limite de velocidade nem benefício de assinante**: este projeto não oferece aceleração de download nem forma de passar por limites de salvamento ou espaço. Regras de limite para não assinantes e cotas de download de compartilhamento são definidas por cada nuvem oficialmente; a ferramenta só faz, dentro das permissões legais da sua própria conta, o que você faria na mão.
- **Risco de controle antirrisco da conta**: chamadas por cookies/API não oficiais podem disparar o controle de risco da nuvem (principalmente no Baidu, para o qual a própria equipe do YunX avisa oficialmente que não recomenda usar). Dê preferência aos drivers oficiais OAuth / Open API (como 115 Open, 123 Open ou drivers oficiais do OpenList) e baixe apenas conteúdo que você tem direito de baixar.

## Licença

O projeto como um todo é distribuído sob **GNU AGPL-3.0-or-later** (veja `LICENSE` e `NOTICE`).
Como parte das estratégias de análise e download foram portadas do projeto YunX-Desktop sob licença AGPL-3.0, qualquer versão derivada modificada distribuída ou oferecida como serviço pela rede também precisa disponibilizar todo o seu código-fonte sob a licença AGPL-3.0.
