# Backup do NB Prime Rent (Supabase)

O plano gratuito do Supabase **não faz backup automático**. Esta rotina faz.

## O que acontece sozinho

| Quando | O que é salvo | Fica guardado por |
|---|---|---|
| Segunda a sábado, 02:00 (Porto Velho) | Banco de dados (todas as tabelas) + logins | 30 dias |
| Domingo, 02:00 | Banco + logins + **arquivos** (contratos, assinaturas, documentos, relatórios de vistoria) | 56 dias |

- Roda no GitHub (aba **Actions**), sem depender do seu computador.
- O arquivo do backup é **criptografado**. Sem a senha (`BACKUP_PASSPHRASE`) ninguém abre, nem você.
- Se algo falhar, o GitHub manda e-mail para você.
- Cada execução mostra um resumo com a contagem de veículos, locatários, contratos, recebimentos etc., para conferir.

## Configuração (uma vez só)

### Passo 1 — Repositório privado
Os backups ficam na aba Actions do repositório, então ele **precisa ser privado**.
GitHub → repositório `nb-prime-rent` → **Settings** → rolar até **Danger Zone** → **Change repository visibility** → **Make private**.
Depois confira se a Vercel continua publicando (faça qualquer commit pequeno e veja o deploy).

### Passo 2 — Cadastrar 4 segredos
GitHub → repositório → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**. Crie um por vez (o nome tem que ser exatamente igual):

1. **`SUPABASE_URL`** — o endereço do projeto, no formato `https://xxxxxxxx.supabase.co`.
   Supabase → projeto → **Project Settings → API → Project URL**.
2. **`SUPABASE_SERVICE_ROLE_KEY`** — chave de serviço (só para baixar os arquivos).
   Supabase → **Project Settings → API Keys** → chave **service_role** (clique em "Reveal" e copie).
   É uma chave poderosa: cole só no GitHub, nunca em conversa ou e-mail.
3. **`SUPABASE_DB_URL`** — endereço do banco com a senha.
   Supabase → botão **Connect** (topo da tela) → aba **Connection string** → **Session pooler** → copie o **URI**.
   Ele vem com `[YOUR-PASSWORD]`: troque pela senha do banco (Project Settings → Database → *Reset database password*, se não souber; o sistema NB Prime não usa essa senha, então trocar é seguro).
   Use o **Session pooler** (não o "Direct connection"): o GitHub só consegue conectar por ele.
4. **`BACKUP_PASSPHRASE`** — invente uma senha longa (de 20 caracteres, com letras e números).
   **Guarde também em um gerenciador de senhas ou anote em lugar seguro.** Se perder, os backups ficam impossíveis de abrir.

### Passo 3 — Testar agora
GitHub → aba **Actions** → **Backup do Supabase** → **Run workflow** (deixe marcado "Incluir também os arquivos") → **Run workflow**.
Em alguns minutos fica verde. Clique na execução: no **resumo** aparecem as contagens e embaixo o arquivo `nb-prime-backup-AAAA-MM-DD-completo`. Se ficar vermelho, a mensagem de erro diz qual segredo falta ou está errado.

## Como baixar um backup
Actions → clique na execução desejada → role até **Artifacts** → clique no nome para baixar (vem num `.zip` com um arquivo `.tar.gz.gpg` dentro).

## Como restaurar (se um dia precisar)
Você vai precisar do `gpg` e do cliente do PostgreSQL (`pg_restore`). Peça ajuda a quem for fazer — o importante é ter o backup e a senha.

1. Descriptografar e abrir:
   ```
   gpg --decrypt nb-prime-backup-AAAA-MM-DD-completo.tar.gz.gpg > backup.tar.gz
   tar -xzf backup.tar.gz
   ```
   (vai pedir a senha `BACKUP_PASSPHRASE`). Ficam: `banco-public.dump`, `banco-logins.dump`, `contagens.txt` e, nos backups de domingo, a pasta `arquivos/documents/`.
2. Criar um projeto Supabase novo (ou usar o atual vazio) e rodar as migrações da pasta `supabase/migrations` **na ordem** para criar a estrutura.
3. Restaurar os dados:
   ```
   pg_restore --data-only --no-owner --disable-triggers -d "<endereço do banco>" banco-public.dump
   pg_restore --data-only --no-owner --disable-triggers -d "<endereço do banco>" banco-logins.dump
   ```
4. Enviar os arquivos de `arquivos/documents/` de volta para o bucket **documents** (Supabase → Storage), mantendo as pastas.
5. Conferir com `contagens.txt` se os números batem.

Antes de restaurar por cima de dados reais, **sempre** faça um backup novo do que existe.

## Limites e cuidados
- O GitHub guarda até 500 MB de artefatos no plano gratuito. Hoje o backup é pequeno; se um dia o espaço acabar, o GitHub avisa e basta apagar execuções antigas (Actions → ... → Delete) ou reduzir o `retention-days` em `.github/workflows/backup.yml`.
- Agendamentos do GitHub podem atrasar alguns minutos. Se o repositório ficar 60 dias sem nenhuma atividade, o GitHub pausa os agendamentos (é só reativar em Actions).
- Este backup guarda o **banco do NB Prime Rent** (schema `public` + logins) e o bucket **documents**. Não inclui outros projetos do Supabase.
- Os logins são salvos em melhor esforço: se o Supabase não permitir, aparece um aviso amarelo na execução e o restante do backup é feito normalmente.
