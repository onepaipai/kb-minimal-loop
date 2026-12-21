# 部署

## 前置条件

- JDK 17、Maven 3.9+（本机 Maven 默认 Java 11 时，启动前需 `export JAVA_HOME` 指向 JDK 17）
- Neon 建好项目和数据库，连接串使用**直连端点**（不要 `-pooler` 端点）
- DeepSeek 平台 API Key、阿里云 DashScope API Key
- 扫描版 PDF 要 OCR 时才需要：服务器装 Tesseract（Linux：`sudo apt install tesseract-ocr`，中文再加 `tesseract-ocr-chi-sim`；Windows：去 tesseract 官网下安装包，装完把安装目录加进 PATH）。没装也不影响启动，只是扫描版 PDF 上传会报 400；普通 PDF、Word、Excel、PPT 不需要它。

## 云端模式环境变量（17 个，模型、数据库和 JWT_SECRET 共 6 个必填，其余可选）

以下为云端模式。本地模式另见文末[本地模式](#本地模式模型与数据库均不出内网)章节。

| 变量 | 说明 | 示例 |
| --- | --- | --- |
| `DEEPSEEK_API_KEY` | DeepSeek API Key | `sk-xxx` |
| `DASHSCOPE_API_KEY` | DashScope API Key | `sk-xxx` |
| `DB_URL` | Neon JDBC 直连地址 | `jdbc:postgresql://ep-xxx.ap-southeast-1.aws.neon.tech/neondb?sslmode=require` |
| `DB_USER` | 数据库用户名 | `neondb_owner` |
| `DB_PASSWORD` | 数据库密码 | `******` |
| `JWT_SECRET` | JWT 签名密钥，至少 32 个字符；未配置时应用拒绝启动 | `换成你自己的长随机串` |
| `ADMIN_USERNAME` | 初始管理员账号，默认 `admin` | `admin` |
| `ADMIN_PASSWORD` | 初始管理员密码；不配则随机生成并打在启动日志里，登录后立即修改 | `******` |
| `OIDC_ENABLED` | 企业登录开关，默认 `false`（不开则 OIDC 不存在，应用不受影响） | `true` |
| `OIDC_CLIENT_ID` | IdP 上注册的应用 Client ID | `rag-java` |
| `OIDC_CLIENT_SECRET` | IdP 上注册的应用 Client Secret | `******` |
| `OIDC_ISSUER_URI` | IdP 的 Issuer 地址（如 Keycloak 的 realm 地址） | `https://idp.example.com/realms/company` |
| `RERANK_ENABLED` | 神经重排开关，默认 `true`；关掉则问答只用 RRF 融合顺序，不调重排接口 | `true` |
| `RERANK_MODEL` | 重排模型，默认 `qwen3-rerank`（`gte-rerank` 已停用） | `qwen3-rerank` |
| `RERANK_BASE_URL` | 重排接口地址，默认 DashScope 原生接口 | `https://dashscope.aliyuncs.com/api/v1/services/rerank/text-rerank/text-rerank` |
| `BLOB_ENABLED` | 上传原件是否存库供下载，默认 `true`；关掉后上传仍正常，只是不能下载原格式（文本预览不受影响） | `false` |
| `BLOB_MAX_SIZE_MB` | 单个原件体积上限（MB），默认 10；超限跳过保存（不阻断入库），Spring 上传总上限另见 `spring.servlet.multipart` | `20` |

## 企业登录 OIDC（可选）

在 IdP（Keycloak / 企业微信 / 钉钉 / Azure AD / Authing 等支持 OIDC 的都行）上注册一个应用：

1. 回调地址（Redirect URI）填 `http://<你的域名或 IP>:8080/login/oauth2/code/kb`；
2. 拿回 Client ID、Client Secret、Issuer URI，配上面 4 个环境变量，重启；
3. 登录页出现“企业账号登录”按钮，点它跳去 IdP 登录，回来自动进应用；首次登录自动建一个 USER 账号（用户名取邮箱本地部分），管理员在用户管理里调它的角色和部门。

注意：开启后启动时要能连到 IdP（拉取 discovery 文档），IdP 挂了启动会失败；不开则完全不受影响。用户首次登录后，管理员需在用户管理里把角色从默认 USER 改成需要的角色。

## 启动

Git Bash：

```bash
export DEEPSEEK_API_KEY=sk-xxx
export DASHSCOPE_API_KEY=sk-xxx
export DB_URL='jdbc:postgresql://ep-xxx.xxx.aws.neon.tech/neondb?sslmode=require'
export DB_USER=neondb_owner
export DB_PASSWORD=xxx
export JWT_SECRET='换成你自己的长随机串'
export ADMIN_PASSWORD='初始管理员密码'
export JAVA_HOME=/d/Java/Java17
mvn clean spring-boot:run
```

Windows CMD：

```bat
set DEEPSEEK_API_KEY=sk-xxx
set DASHSCOPE_API_KEY=sk-xxx
set DB_URL=jdbc:postgresql://ep-xxx.xxx.aws.neon.tech/neondb?sslmode=require
set DB_USER=neondb_owner
set DB_PASSWORD=xxx
set JWT_SECRET=换成你自己的长随机串
set ADMIN_PASSWORD=初始管理员密码
mvn clean spring-boot:run
```

启动时 Spring 自动执行 `schema.sql`（建 extension、建表、建 HNSW 索引，全部 `IF NOT EXISTS`，可重复执行；`chat_memory` 与 `app_user` 两张表也是这里建的）。

## 首次登录

启动后库里没有管理员时自动播种一个（见上表 `ADMIN_USERNAME`/`ADMIN_PASSWORD`）：

```bash
curl -X POST http://localhost:8080/api/auth/login -H "Content-Type: application/json" -d '{"username":"admin","password":"<初始密码>"}'
```

拿到 `token` 后每个请求带 `Authorization: Bearer <token>`（有效期 8 小时）；登录后立即调 `POST /api/auth/change-password` 改掉初始密码，再用管理员账号创建普通用户（见 [接口](api.md)）。

## 运行期配置

- 上传上限：单文件 20MB（PDF 带图体积大），请求总量 30MB，超出直接拒绝；超过 5MB 的旧说法已作废，以 `application.yml` 的 `spring.servlet.multipart` 为准。
- 上传的 `.txt` 必须 UTF-8 编码，否则中文会乱码。
- Tika 包体积大，打包与首次解析偏慢属正常；Tika 不含 OCR，扫描版 PDF 返回 400。

## 本地模式（模型与数据库均不出内网）

同一套代码支持两种部署形态，部署时二选一：

- **云端模式**：按上面的环境变量表配置，聊天走 DeepSeek、向量与重排走 DashScope、数据库走 Neon。
- **本地模式**：聊天与向量改指向本地 OpenAI 兼容服务，重排关掉，数据库改指向自建 Postgres。

模型与向量地址已做成环境变量占位符，无需改代码、无需改表结构（向量维度固定 1024）。

### 本地模式环境变量

| 变量 | 说明 | 示例 |
| --- | --- | --- |
| `CHAT_BASE_URL` | 本地聊天模型端点，须 OpenAI 兼容 | `http://localhost:11434/v1` |
| `CHAT_MODEL` | 本地聊天模型名 | `qwen2.5:7b` |
| `CHAT_API_KEY` | 任意占位值（本地服务不校验 key 时也必须非空） | `ollama` |
| `EMBEDDING_BASE_URL` | 本地向量模型端点，须 OpenAI 兼容 | `http://localhost:11434/v1` |
| `EMBEDDING_MODEL` | 本地向量模型名，**须输出 1024 维** | `bge-large-zh-v1.5` |
| `EMBEDDING_API_KEY` | 任意占位值 | `ollama` |
| `RERANK_ENABLED` | 本地模式设为 `false`，回退 RRF 融合顺序 | `false` |
| `DB_URL` / `DB_USER` / `DB_PASSWORD` | 指向自建 Postgres | `jdbc:postgresql://localhost:5432/ragdb` |
| `JWT_SECRET` | 至少 32 字符，同云端模式 | `换成你自己的长随机串` |

云端模式的 `DEEPSEEK_API_KEY` / `DASHSCOPE_API_KEY` 在本地模式可不配：占位符优先级为 `CHAT_API_KEY` > `DEEPSEEK_API_KEY` > `ollama`（向量侧同理）。

本地模型服务须提供 OpenAI 兼容的 `/chat/completions` 与 `/embeddings` 端点（Ollama、vLLM、LM Studio 等均支持）。**向量模型必须输出 1024 维**：维度与 `EmbeddingConfig.EMBEDDING_DIMENSION`、`schema.sql` 的 `embedding vector(1024)` 三处绑定，换其他维度的模型需改代码并重建表。

### 本地数据库准备

自建 Postgres 需安装 `vector`（pgvector）与 `pg_trgm` 扩展；应用启动时执行 `schema.sql`（均为 `IF NOT EXISTS`，可重复执行）会自动建扩展与表。存储层深度依赖 Postgres 专有语法（JSONB、ILIKE、pg_trgm、BYTEA、HNSW 等），不能用 MySQL 替代。

### 换模型后的数据迁移

**换用本地 embedding 模型后，存量向量必须重新入库**：即使同为 1024 维，不同模型生成的向量不在同一空间，混用会导致检索结果错乱。删除原文档后重新上传即可走新模型重新切块入库。

### 本地模式启动示例

```bash
export CHAT_BASE_URL=http://localhost:11434/v1
export CHAT_MODEL=qwen2.5:7b
export CHAT_API_KEY=ollama
export EMBEDDING_BASE_URL=http://localhost:11434/v1
export EMBEDDING_MODEL=bge-large-zh-v1.5
export EMBEDDING_API_KEY=ollama
export RERANK_ENABLED=false
export DB_URL='jdbc:postgresql://localhost:5432/ragdb'
export DB_USER=rag
export DB_PASSWORD=xxx
export JWT_SECRET='换成你自己的长随机串'
export JAVA_HOME=/d/Java/Java17
mvn clean spring-boot:run
```

> 注意：云端模式漏配 Key 现在不会导致启动失败（占位符有默认值 `ollama`），而是调用模型时返回 401。云端部署务必确认 `DEEPSEEK_API_KEY` 与 `DASHSCOPE_API_KEY` 已正确配置。
