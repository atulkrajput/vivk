# VIVK MVP - India's Smartest AI Assistant

VIVK (Virtual Intelligent Versatile Knowledge) is an AI-powered assistant platform built specifically for the Indian market. This MVP provides users with AI-powered conversations, subscription management, and usage tracking through a modern web interface with affordable pricing tiers.

## 🚀 Features

- **AI-Powered Chat**: Natural conversations with Claude AI
- **Subscription Tiers**: Free, Pro (₹499/month), Business (₹2,999/month)
- **Usage Tracking**: Daily limits for free users, unlimited for paid
- **Indian Context**: Built to understand Indian culture and business practices
- **Secure Authentication**: Email/password with JWT sessions
- **Payment Integration**: Razorpay for Indian payment methods
- **Real-time Streaming**: Live AI response streaming

## 🛠️ Tech Stack

- **Frontend & Backend**: Next.js 14 with App Router
- **Language**: TypeScript
- **Styling**: Tailwind CSS
- **Database**: Supabase PostgreSQL
- **Authentication**: NextAuth.js v5
- **AI Integration**: Anthropic Claude API
- **Payments**: Razorpay
- **Caching**: Upstash Redis
- **Email**: Resend
- **Deployment**: Vercel

## 📋 Prerequisites

- Node.js 18+ 
- npm or yarn
- Supabase account
- Anthropic API key
- Razorpay account
- Upstash Redis account
- Resend account

## 🚀 Getting Started

1. **Clone the repository**
   ```bash
   git clone <repository-url>
   cd vivk-mvp
   ```

2. **Install dependencies**
   ```bash
   npm install --legacy-peer-deps
   ```

3. **Set up environment variables**
   ```bash
   cp .env.example .env.local
   ```
   Fill in your API keys and database URLs in `.env.local`

4. **Run the development server**
   ```bash
   npm run dev
   ```

5. **Open your browser**
   Navigate to [http://localhost:3000](http://localhost:3000)

## 📁 Project Structure

```
src/
├── app/                    # Next.js App Router pages
│   ├── (auth)/            # Authentication routes
│   ├── (dashboard)/       # Protected dashboard routes
│   ├── api/               # API routes
│   ├── landing/           # Landing page
│   └── app/               # Main application
├── components/            # Reusable UI components
│   ├── ui/               # Base UI components
│   ├── chat/             # Chat-specific components
│   ├── auth/             # Authentication components
│   └── dashboard/        # Dashboard components
├── lib/                  # Utility libraries
├── types/                # TypeScript type definitions
└── middleware.ts         # Next.js middleware
```

## 🔧 Development Commands

```bash
# Development server
npm run dev

# Build for production
npm run build

# Start production server
npm start

# Type checking
npm run type-check

# Linting
npm run lint
```

## 🌐 Environment Variables

See `.env.example` for all required environment variables:

- Database: Supabase URL and keys
- Authentication: NextAuth secret and URL
- AI: Anthropic API key
- Payments: Razorpay keys
- Caching: Upstash Redis URL and token
- Email: Resend API key

## � Admin Panel

The admin panel at `/admin` has its own login, separate from user accounts. No user session, whatever its email, can open it.

**Access URL:** `https://www.vivk.in/admin`

**Authentication:** `/admin/login` checks `ADMIN_EMAIL` and `ADMIN_PASSWORD_HASH` and sets a signed 8-hour cookie (`ADMIN_SESSION_SECRET`). The middleware and every admin API check it on the server. Create the values with `node scripts/hash-admin-password.js`.

### Admin Pages

| Route | Description |
|-------|-------------|
| `/admin` | Dashboard overview — total users, active subscriptions, monthly revenue, messages, AI tokens used, error rate |
| `/admin/users` | User management — search, filter by plan, view details, message counts, pagination |
| `/admin/subscriptions` | Subscription tracking — plan distribution, revenue metrics, recent paid users list |
| `/admin/tracking` | Tracking codes — manage Google Analytics, Facebook Pixel, GTM, and custom scripts |
| `/admin/plans` | Plan management — edit pricing, daily message limits, AI model assignment, enable/disable plans |
| `/admin/ai-keys` | AI key management — configure Anthropic/Groq/OpenAI keys, view usage, set monthly limits |
| `/admin/errors` | Error & usage tracking — API error logs by severity, daily usage history (messages, tokens, active users) |
| `/admin/chat` | Personal chat through the model router, with a model picker |
| `/admin/usage` | Model, tokens and cost of every router request |
| `/admin/notes` | Personal notes, including those saved through MCP |
| `/admin/mcp` | MCP server URL, token and regenerate button |
| `/admin/settings` | Platform settings — maintenance mode toggle, platform info |

### Admin API Endpoints

All admin APIs require the admin session cookie:

- `GET /api/admin/dashboard` — Platform metrics
- `GET /api/admin/users` — List users (supports `?search=`, `?tier=`, `?page=`)
- `GET /api/admin/subscriptions` — Subscription stats and recent paid users
- `GET/POST /api/admin/tracking` — Read/write tracking code configuration
- `GET/POST /api/admin/plans` — Read/write plan configuration
- `GET/POST /api/admin/ai-keys` — AI provider key management
- `GET /api/admin/errors` — Error logs and usage history
- `GET/POST /api/admin/maintenance` — Maintenance mode control

### Personal admin area (chat, usage, notes, MCP)

These pages need the admin login **and** one linked user account, whose chats and notes they work on. A unique key on `users.is_admin` makes a second admin account impossible.

1. Run the migration: `mysql -u USER -p DB_NAME < sql/005_admin_area.sql`
2. Link your account (register it first): `node scripts/set-admin-user.js you@example.com`
3. Set `ANTHROPIC_API_KEY` and/or `GROQ_API_KEY`. The router reads keys from the environment only; keys saved under Admin > AI Keys are for the public chat.

The router picks a model by manual choice, then task (code, summary), then prompt length. Models and prices are in `src/lib/admin-router/models.ts`, the rules in `route.ts` beside it. Each request is logged in `ai_request_logs`.

| Prompt | Tier | Default model |
|--------|------|---------------|
| Summary, or a short chat message (150 tokens or less) | cheap | Claude Haiku 5.5 |
| Ordinary chat | balanced | Claude Sonnet 5.6 |
| Code, or a very long prompt (over 30,000 tokens) | strong | Claude Opus 5.6 |

Without `ANTHROPIC_API_KEY` each tier uses its Groq model instead. To change a tier, set `ROUTER_CHEAP_MODEL`, `ROUTER_BALANCED_MODEL` or `ROUTER_STRONG_MODEL` to a model id from `models.ts`, or to `local`.

**Fallback.** A cheap answer is checked before it is shown. If it failed, was refused, took over 20 seconds, came back empty, cut off, repetitive, far too short, or opens by giving up ("I'm not sure", "As an AI..."), it is thrown away and the question goes to `ROUTER_FALLBACK_MODEL` (default: the balanced tier). Both calls are logged: the cheap row says why in `error_message`, the retry row has `route_reason = 'fallback'`. Set `ROUTER_FALLBACK=off` to stream cheap answers straight through with no check.

**Local model.** Any OpenAI-compatible server works (Ollama, LM Studio, vLLM). Set `ROUTER_LOCAL_BASE_URL` (for Ollama, `http://localhost:11434/v1`) and `ROUTER_LOCAL_MODEL`, then `ROUTER_CHEAP_MODEL=local`. It is logged at no cost. A server on your own PC is only reachable from Vercel if you expose it, for example through a tunnel; keep a key on it (`ROUTER_LOCAL_API_KEY`) if you do.

## 🔌 MCP Server

`/api/mcp` lets Claude use your VIVK data. It is part of the Next.js app, so there is nothing extra to run or host. It uses the official TypeScript MCP SDK over stateless Streamable HTTP.

| Tool | What it does |
|------|--------------|
| `search_my_chats(query)` | Find your chats by title or message text |
| `get_chat(id, offset?)` | Read one chat, in pages if it is long |
| `list_notes()` | List your notes |
| `save_note(title, body)` | Save a new note (the only tool that saves content) |
| `ask_vivk(prompt, model?)` | Ask through the model router. Costs money and adds a usage log row; no chat is saved |

### Set it up

1. Finish the personal admin area steps above.
2. Generate a secret and set it as `MCP_TOKEN_SECRET`. It must be 32+ characters and different from every other secret:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
3. Restart or redeploy, open `/admin/mcp` and click **Show token**.

The token is derived from `MCP_TOKEN_SECRET` and a version number, so it is never stored. **Regenerate token** raises the version and the old token stops working at once. Changing `MCP_TOKEN_SECRET` also revokes it.

### Connect it to Claude as a custom connector

Claude connects from the internet, so the site must be deployed on a public HTTPS URL. `localhost` will not work here.

Claude signs in with OAuth, which the app serves itself (`src/lib/mcp/oauth.ts`): discovery at `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`, client registration at `/api/oauth/register`, consent at `/admin/oauth/authorize` (needs the admin login) and tokens at `/api/oauth/token`. It is stateless, so it needs no tables. Codes and refresh tokens are single-use when Upstash Redis is set. Without Redis, a code expires in 5 minutes and can only be redeemed with its PKCE verifier, but a refresh token stays reusable until it expires (30 days) or you click Regenerate token, so set Redis in production. Registration and token exchange are rate-limited per IP.

1. In Claude, open **Customize > Connectors**, then **Add custom connector**. On Team and Enterprise plans everyone in the organization would reach your data, so use a personal account.
2. Server URL: `https://www.vivk.in/api/mcp`. Copy it from `/admin/mcp`, because the URL must match the host exactly. Leave the OAuth client ID and secret empty.
3. Click **Add**, then **Connect**. Claude opens `/admin/oauth/authorize`; sign in to the admin panel if asked and click **Allow**.
4. Enable the connector in a chat.

**Regenerate token** on `/admin/mcp` revokes the static token and every OAuth token. Connect again afterwards.

The static token still works wherever a client can send a header: Claude Code (below), or Claude's **Request headers** option (a beta that not every account has: choose **No sign-in**, header `authorization`, value `Bearer <token>`).

### Test it locally

```bash
npm run dev
curl http://localhost:3000/api/mcp \
  -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

A missing, wrong or old token gets `401`, then `429` after five failures from one address. Claude Code can use a local server:

```bash
claude mcp add --transport http vivk http://localhost:3000/api/mcp --header "Authorization: Bearer <token>"
```

### Tests

```bash
npx jest admin-access mcp.test admin-router
# Against a throwaway MySQL database (drops its tables):
ADMIN_TEST_DATABASE_URL=mysql://root@localhost:3306/vivk_admin_test npx jest --forceExit admin-area.mysql
```

## 📊 Current Status

✅ **Completed**:
- Next.js 15 project with TypeScript and App Router
- Tailwind CSS with VIVK design system
- Landing page at root (/)
- Authentication (login, register, reset-password)
- AI chat interface with streaming
- Dashboard with usage stats
- Subscription & billing management
- Razorpay payment integration
- Admin panel with full platform management
- Privacy Policy, Terms of Service, Refund Policy pages

🚧 **Planned**:
- Team collaboration features (Business plan)
- Multi-language support
- Advanced analytics dashboard

## 🚀 Deployment

The application is configured for Vercel deployment:

1. Connect your GitHub repository to Vercel
2. Set environment variables in Vercel dashboard
3. Deploy automatically on push to main branch

## 📝 License

This project is proprietary software for VIVK platform.

## 🤝 Contributing

This is a private project. Please contact the team for contribution guidelines.

---

Made with ❤️ in India for India 🇮🇳