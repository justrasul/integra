# 10 — LLM cost routing: Claude tiers, Chinese-developed models, token efficiency

Status: research note, all sources opened on **2026-12-12** unless marked UNVERIFIED.
Scope: deal-flow intake pipeline (clean-up/structuring → clarifying questions → advisory scoring with quotes → translation → digests/briefs → embeddings), Kazakh/Russian/English, tens to ~1,000 proposals per month.

Method and caveats:

- Prices were read from the vendors' own pages or APIs. Pages were read through a fetch tool that summarises page text; tables that failed to render are marked UNVERIFIED rather than filled from memory.
- Prices for third-party hosts (Together, Fireworks, DeepInfra, etc.) were read from OpenRouter's public endpoints API, which lists each host's price; the hosts' own price pages were not opened (marked "via OR").
- "$" is USD. "MTok" = one million tokens. "in/out" = input/output price per MTok.
- Nothing here is legal advice.

Headline (details in sections 7 and "Deviations"):

- Anthropic's smallest current tier (Claude Haiku 5.5, $0.10/$0.50) is priced **at or below** the Chinese "flash" tier (DeepSeek V4.1 Flash $0.15–0.30/$0.60–1.20, GLM-5.3-Flash $0.15/$0.50, Qwen3.8-Flash $0.15/$0.47, MiniMax M3.1-Flash $0.15/$0.60).
- For a heavy proposal (voice note + 20-page deck + 15-slide presentation) the modelled cost is **$1.42** all on the top tier, **$0.43** with Claude tiering, **$0.35–0.38** with a Chinese-developed model on the non-scoring steps. Scoring on the top tier is ~80% of the tiered cost, so replacing the cheap steps saves **$0.6–10 per month at 200 proposals**.
- Recommendation: Claude-only tiering in production; treat Chinese open-weight models as (i) a self-hosted option for strictly confidential material and (ii) an eval-gated experiment, not a cost lever.

---

## 1. Anthropic model lineup and prices

### Findings

Current models and list prices (first-party Claude API; also the rates for Claude Platform on AWS and Microsoft Foundry, billed in consumption units):

| Model | Input | 5-min cache write | 1-h cache write | Cache read | Output | Batch in/out |
|---|---|---|---|---|---|---|
| Claude Fable 5.2 (`claude-fable-5-2`) | $8 | $10 | $16 | $0.20 | $40 | $4 / $20 |
| Claude Fable 5.1, Fable 5 | $10 | $12.50 | $20 | $0.25 (5.1), $1 (5) | $50 | $5 / $25 |
| Claude Opus 5.5 (`claude-opus-5-5`) | $4 | $5 | $8 | $0.20 | $20 | $2 / $10 |
| Claude Opus 5, 4.8, 4.7, 4.6, 4.5 | $5 | $6.25 | $10 | $0.50 | $25 | $2.50 / $12.50 |
| Claude Sonnet 5.5 (`claude-sonnet-5-5`) | $2 | $2.50 | $4 | $0.10 | $10 | $1 / $5 |
| Claude Sonnet 5 | $2 | $2.50 | $4 | $0.20 | $10 | $1 / $5 |
| Claude Sonnet 4.6 | $3 | $3.75 | $6 | $0.30 | $15 | $1.50 / $7.50 |
| Claude Haiku 5.5 (`claude-haiku-5-5`), prompt ≤ 100k tokens | $0.10 | $0.125 | $0.20 | $0.01 | $0.50 | $0.05 / $0.25 |
| Claude Haiku 5.5, prompt > 100k tokens | $0.50 | $0.625 | $1 | $0.05 | $2.50 | $0.25 / $1.25 |
| Claude Haiku 4.5 | $1 | $1.25 | $2 | $0.10 | $5 | $0.50 / $2.50 |

Claude Mythos 5.x is listed at Fable prices but is limited to verified organisations; not relevant here.

Pricing rules:

- **Prompt caching**: 5-minute write = 1.25× input, 1-hour write = 2× input, read = 0.1× input on most models, 0.05× on Opus 5.5 and Sonnet 5.5, 0.025× on Fable 5.2/5.1. Break-even: one read (5-minute) or two reads (1-hour). Up to 4 breakpoints; 20-block lookback; minimum cacheable prefix 512 tokens on Fable 5.x, Opus 5.5/5, Sonnet 5.5, Haiku 5.5. Caches are isolated per organisation and per workspace.
- **Message Batches**: 50% off input and output; stacks with caching. Limits: 100,000 requests or 256 MB per batch; most batches finish within 1 hour, hard limit 24 hours; results kept 29 days.
- **Long context**: 1M-token window at standard price on Claude 4.6+ models, **except Haiku 5.5**, which charges 5× once a request's prompt exceeds 100,000 tokens (the whole request is repriced).
- **Data residency**: `inference_geo: "us"` costs 1.1×; default is `"global"`. The only workspace geo (storage at rest) is `"us"`.
- **Fast mode**: Fable 5.2 $16/$80, Opus 5.5 $8/$40; not combinable with Batch. Not needed here.
- **Tokenizer**: Claude 4.7+ models use a tokenizer that produces "approximately 30% more tokens for the same text" than earlier models; the page says to measure with token counting on the target model.
- **Tool-use overhead**: 286 system-prompt tokens when tools are declared (Opus 5.5, Sonnet 5.5, Haiku 5.5).
- **Embeddings**: Anthropic has no embedding model; its docs point to Voyage AI (voyage-4 family; `voyage-4-nano` is open-weight, Apache-2.0).
- **Data handling**: API prompts/outputs are "not retained by default"; never used for training without express permission. Exception: Fable/Mythos 5.x are "Covered Models" that **require 30-day retention** and are not available under zero data retention (ZDR) unless Anthropic authorises it. Opus 5.5, Sonnet 5.5 and Haiku 5.5 are ZDR-eligible under an arrangement requested from Anthropic sales.
- **Availability**: Kazakhstan is on the Claude API supported-regions list.
- From Anthropic's SDK reference bundled with our tooling (cached 2026-11-03, not re-opened today): Fable 5.2, Opus 5.5 and Sonnet 5.5 reject forced `tool_choice` (`any`/`tool`); JSON must come from structured outputs (`output_config.format`) or `strict: true` tools. Thinking cannot be disabled on Fable 5.2 and Opus 5.5; thinking tokens bill as output; depth is set with `output_config.effort`.

### Sources

- https://platform.claude.com/docs/en/about-claude/pricing (checked 2026-12-12)
- https://platform.claude.com/docs/en/build-with-claude/prompt-caching (checked 2026-12-12)
- https://platform.claude.com/docs/en/build-with-claude/batch-processing (checked 2026-12-12)
- https://platform.claude.com/docs/en/manage-claude/api-and-data-retention (checked 2026-12-12)
- https://platform.claude.com/docs/en/manage-claude/data-residency (checked 2026-12-12)
- https://platform.claude.com/docs/en/build-with-claude/embeddings (checked 2026-12-12)
- https://platform.claude.com/docs/en/api/supported-regions (checked 2026-12-12)

### Impact on design

- Three working tiers: Haiku 5.5 (extraction, translation, classification), Sonnet 5.5 (escalation tier), Opus 5.5 or Fable 5.2 (scoring). Haiku 5.5 is 80× cheaper than Fable 5.2 on both input and output.
- Keep every Haiku 5.5 request under 100,000 prompt tokens (cap or chunk large decks), otherwise the request costs 5×.
- Fable 5.2 cannot be used under ZDR. If confidential topics need ZDR, their scorer is Opus 5.5.
- Storage at rest and inference are in the US (or global); there is no Kazakhstan or EU pinning on the first-party API. This is a cross-border transfer (section 5).

---

## 2. Chinese-developed model families

### Findings

#### Price comparison (list prices, USD per MTok)

| Provider / model | In | Out | Cached in | Context | Where the first-party API runs | Open weights (licence) |
|---|---|---|---|---|---|---|
| **Claude Haiku 5.5** (reference) | 0.10 | 0.50 | 0.01 | 1M (5× above 100k) | US / global | no |
| **Claude Sonnet 5.5** (reference) | 2.00 | 10.00 | 0.10 | 1M | US / global | no |
| **Claude Opus 5.5** (reference) | 4.00 | 20.00 | 0.20 | 1M | US / global | no |
| DeepSeek `deepseek-flash` (V4.1-Flash-1017), off-peak | 0.15 | 0.60 | 0.003 | 1M, 384K out | Mainland China (privacy policy: stored in PRC) | yes, MIT |
| DeepSeek `deepseek-flash`, peak | 0.30 | 1.20 | 0.006 | | | |
| DeepSeek `deepseek-v4-pro` (V4-Pro-0813), off-peak / peak | 0.66 / 1.32 | 1.98 / 3.96 | 0.022 / 0.044 | 1M, 384K out | Mainland China | yes, MIT |
| Alibaba `qwen4-max` (Singapore "International") | 1.50 | 4.50 | discount, rate not listed | 1M tier | Singapore; other regions: US Virginia, Frankfurt, Tokyo, Hong Kong, Beijing | not seen on Hugging Face |
| Alibaba `qwen3.7-plus` (≤256K / >256K) | 0.40 / 1.20 | 1.60 / 4.80 | | 1M | as above | — |
| Alibaba `qwen3.8-flash` | 0.15 | 0.47 | | 1M tier | as above | Qwen3.8-Flash-Next: custom "qwen-community-1.0" |
| Alibaba `qwen-flash` (≤256K) | 0.05 | 0.40 | | 1M | as above | — |
| Alibaba `qwen-mt-plus` / `-flash` / `-lite` (translation) | 2.46 / 0.16 / 0.12 | 7.37 / 0.49 / 0.36 | | UNVERIFIED | as above | — |
| Qwen4-35B-A3B, Qwen3.8-27B (small open models) | 0.06 (via OR) | 0.36 (via OR) | | 1M / 262K | third-party hosts | yes, Apache-2.0 |
| Moonshot `kimi-k3.1-pro` | 2.00 (via OR; first-party table UNVERIFIED) | 10.00 | 0.20 | 1,048,576 | `api.moonshot.ai`; location not stated | yes, custom "kimi-k3.1-pro" licence |
| Z.ai `GLM-5.4` | 1.40 | 4.40 | 0.26 | 1M (via OR) | Singapore entity; "generally processed" in Singapore | 5.4 not seen; GLM-5.3 custom; GLM-5.2 MIT |
| Z.ai `GLM-5.3-Flash` | 0.15 | 0.50 | 0.03 | 1M (via OR) | as above | yes, MIT |
| Z.ai `GLM-4.7-FlashX` / `GLM-4.7-Flash` | 0.07 / free | 0.40 / free | 0.01 | UNVERIFIED | as above | GLM-4.7-Flash MIT |
| MiniMax `MiniMax-M4` | 0.80 | 3.10 | 0.05 | 1M | `platform.minimax.io`; location UNVERIFIED | page says "open-weight flagship"; not seen on Hugging Face |
| MiniMax `MiniMax-M3.1-Flash` | 0.15 | 0.60 | 0.015 | 1M | as above | yes, custom "minimax-community" |
| BytePlus ModelArk `seed-2-0-pro` (≤128K) | 0.50 | 3.00 | 0.10 | 256K | Johor (AP) and Dublin (EU), cross-region spillover | no |
| BytePlus `seed-2-0-lite` / `seed-2-0-mini` (≤128K) | 0.25 / 0.10 | 2.00 / 0.40 | 0.05 / 0.02 | 256K | as above | no |
| Tencent `hy4` / `hy4-flash` (via OR) | 0.417 / 0.07 | 1.25 / 0.281 | | 1M | UNVERIFIED | Hy-MT3 translation models: Apache-2.0 |
| Baidu `ernie-5.5-flash-preview` (via OR) | 0.28 | 1.13 | | 1M | UNVERIFIED | UNVERIFIED |
| StepFun `step-5` (via OR) | 1.00 | 2.70 | | 1M | UNVERIFIED | UNVERIFIED |
| 01.AI | no current listing found | | | | | UNVERIFIED |

#### DeepSeek

- Models: `deepseek-flash` (DeepSeek-V4.1-Flash-1017) and `deepseek-v4-pro` (DeepSeek-V4-Pro-0813). Legacy `deepseek-v4-flash` names are served by V4.1 Flash.
- Peak hours 01:00–04:00 and 06:00–10:00 UTC on weekdays; off-peak is half price. In UTC+5 that is roughly 06:00–09:00 and 11:00–15:00, i.e. most of a Kazakhstan working day is peak.
- API: OpenAI format at `https://api.deepseek.com`, Anthropic format at `https://api.deepseek.com/anthropic`. Tool calls yes. JSON output is `response_format: {"type":"json_object"}` only; the guide warns the content can come back as spaces only and must be retried. JSON-schema-constrained output is not documented.
- Data: the privacy policy (updated 2026-02-10) says personal data is collected, processed and stored in the People's Republic of China; training of models is a listed purpose with a right to opt out; retention "as long as necessary". The policy does not clearly cover API traffic. Open Platform terms (effective 2026-04-29): PRC law, courts at the company's registered office; no confidentiality clause; export-control and sanctions clause.
- Open weights: all V4 checkpoints are MIT on Hugging Face. V4.1-Flash-1017 is 763B parameters (511 GB); V4-Pro-0813 is 1,650B parameters (1.78 TB).

#### Alibaba Qwen (Model Studio)

- Flagship `qwen4-max`; mid `qwen3.7-plus`; cheap `qwen3.8-flash`, `qwen-flash`. Batch is 50% for models that support it; cache hits are discounted (the page gives 10% of input as an example); batch and cache discounts do not combine.
- Regions: Singapore, US (Virginia), Germany (Frankfurt), Japan (Tokyo), Hong Kong, China (Beijing). "The region sets where requests and results are stored; the deployment scope sets where inference runs." A "Global" scope uses a larger inference pool and the page does not say where it runs; pick a geography-specific scope (EU, US) for a boundary. Keys do not work across regions.
- API: OpenAI-compatible (`/compatible-mode/v1`) and Anthropic-compatible (`/apps/anthropic`) paths.
- Data: the Model Studio privacy notice says Alibaba Cloud "will never use your data for model training"; call data is stored, retention period not stated. Contracting entity UNVERIFIED.
- Embeddings: `text-embedding-v4` and `qwen3.7-text-embedding` $0.07/MTok; `qwen3-rerank` $0.10/MTok.
- Open weights: Qwen4-35B-A3B and Qwen3.8-27B are Apache-2.0. Qwen3.8-Flash-Next (180B parameters) and Qwen3.8-2.4T-A95B have custom licences.

#### Moonshot Kimi

- K3 series (`kimi-k3.1-pro`, `kimi-k3`), 1,048,576-token context. K2 models are retired by end of December 2026.
- Price: the first-party table did not render (UNVERIFIED). OpenRouter lists the Moonshot endpoint for K3.1 Pro at $2/$10; Amazon Bedrock lists "Kimi K3.1 Pro – Highspeed" at $4/$20 and "Kimi 3" at $3/$15. The Kimi flagship therefore costs the same as Claude Sonnet 5.5 or more.
- Batch is billed at 60% of standard. Caching is automatic with a 5-minute TTL.
- API: OpenAI-compatible `https://api.moonshot.ai/v1`, Anthropic-compatible `https://api.moonshot.ai/anthropic`.
- Data: "By default, the Kimi Open Platform does not use enterprise customer data to train models"; ZDR for enterprise customers on request through sales. Operating entity is a private limited company; hosting country not stated.
- Open weights: Kimi-K3.1-Pro and Kimi-K3 (2.78T parameters, 1.56 TB) under custom licences. Not self-hostable at our scale.

#### Zhipu / Z.ai GLM

- GLM-5.4 (flagship price tier), GLM-5.3-Flash, GLM-4.7-FlashX; GLM-4.7-Flash and GLM-4.5-Flash are free.
- API: OpenAI-compatible at `https://api.z.ai/api/paas/v4/`.
- Data: operator is a Singapore company; data "generally processed" in Singapore; no training on end-user content except for abuse prevention, safety and support; no default ZDR, available by separate written agreement; privacy policy updated 2026-12-05.
- Open weights: GLM-5.3-Flash MIT (321B parameters), GLM-5.2 MIT (753B), GLM-5.3 custom licence.
- Export control: Zhipu entities were added to the US Entity List in January 2025 (Federal Register document 2025-00704, found via search, not opened).

#### MiniMax

- MiniMax-M4 $0.80/$3.10; MiniMax-M3.1-Flash $0.15/$0.60; legacy M3 $0.30/$1.20 (≤512K). Priority tier is 1.5×. 1M context.
- An Anthropic-compatible API reference is linked from the models page; base URLs and data terms were not opened (UNVERIFIED).
- Open weights: M3.1-Flash (220B parameters) and M3 under the custom "minimax-community" licence.

#### ByteDance (BytePlus ModelArk, international)

- First-party Seed models plus hosted DeepSeek V4.1 Flash (same prices as DeepSeek) and GLM-5.4. Standard, Flex (about 50% off) and Batch (50% off) tiers.
- Regions: Johor, Asia Pacific (`ark.ap-southeast.bytepluses.com`) and Dublin, EU (`ark.eu-west.bytepluses.com`). Requests are "primarily routed" to the endpoint's region but may spill over to the other region. Data-processing terms not opened (UNVERIFIED).

#### Tencent, Baidu, StepFun, 01.AI

- Not researched in depth. Prices above are OpenRouter listings only.
- Relevant exception: Tencent's **Hy-MT3** translation models (1.8B, 7B, 30B-A3B; Apache-2.0; Hugging Face language tags include `en`, `ru`, `kk`; GGUF builds published). A Tencent Hunyuan MT system ranked first in almost every language pair in the WMT25 preliminary automatic ranking (section 3). These are small enough to run on one GPU or a CPU.

### Sources

- https://api-docs.deepseek.com/quick_start/pricing (checked 2026-12-12)
- https://api-docs.deepseek.com/guides/json_mode (checked 2026-12-12)
- https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html (checked 2026-12-12)
- https://cdn.deepseek.com/policies/en-US/deepseek-open-platform-terms-of-service.html (checked 2026-12-12)
- https://www.alibabacloud.com/help/en/model-studio/model-pricing (checked 2026-12-12)
- https://www.alibabacloud.com/help/en/model-studio/regions/ (checked 2026-12-12)
- https://www.alibabacloud.com/help/en/model-studio/privacy-notice (checked 2026-12-12)
- https://platform.kimi.ai/docs/pricing/chat (checked 2026-12-12; price table empty)
- https://platform.kimi.ai/docs/api/overview.md (checked 2026-12-12)
- https://platform.kimi.ai/docs/guide/zero-data-retention.md (checked 2026-12-12)
- https://platform.kimi.ai/docs/agreement/userprivacy.md (checked 2026-12-12)
- https://docs.z.ai/guides/overview/pricing (checked 2026-12-12)
- https://docs.z.ai/guides/overview/quick-start (checked 2026-12-12)
- https://docs.z.ai/legal-agreement/privacy-policy (checked 2026-12-12)
- https://platform.minimax.io/docs/guides/pricing (checked 2026-12-12)
- https://platform.minimax.io/docs/guides/models-intro (checked 2026-12-12)
- https://docs.byteplus.com/docs/en/modelark/model-pricing.md (checked 2026-12-12)
- https://docs.byteplus.com/docs/en/modelark/region-availability.md (checked 2026-12-12)
- https://huggingface.co/api/models?author=deepseek-ai , `?author=Qwen`, `?author=moonshotai`, `?author=zai-org`, `?author=MiniMaxAI`, `?author=tencent&search=MT`, and `https://huggingface.co/api/models/<id>` for licences and parameter counts (checked 2026-12-12)
- https://openrouter.ai/api/v1/models and `https://openrouter.ai/api/v1/models/<id>/endpoints` (checked 2026-12-12)
- https://aws.amazon.com/bedrock/pricing/ (checked 2026-12-12)

### Impact on design

- Only two cost positions matter against Claude: (i) nothing in the Chinese "flash" tier undercuts Haiku 5.5 at list price; (ii) Chinese flagships ($1.4–2 in, $4.4–10 out) sit between Haiku and Sonnet 5.5 and would only save money if they could replace Sonnet 5.5 or Opus 5.5 on a task, which must be proven by evals.
- DeepSeek first-party is ruled out for anything containing proposal content: storage in mainland China, PRC governing law, training as a stated purpose, no confidentiality clause.
- All vendors offer OpenAI-compatible endpoints; DeepSeek, Alibaba and Moonshot also offer Anthropic-compatible ones. One OpenAI-compatible adapter covers the whole class (section 8).
- Structured output differs: DeepSeek first-party gives JSON mode only. Schema-constrained output must be re-checked per host.
- Only small Apache-2.0/MIT models (Qwen3.8-27B, Qwen4-35B-A3B, Hy-MT3) are realistic to self-host; the flagships are 300B–2.8T parameters.

---

## 3. Quality evidence for Russian and Kazakh

### Findings

- **No published evaluation was found that compares any current model in section 1 or 2 (Claude 5.x, DeepSeek V4, Qwen4, Kimi K3, GLM-5.x) on Kazakh.** Kazakh quality for extraction, translation and scoring must be measured in our own evals.
- **KazMMLU** (ACL 2025; 10,969 Kazakh and 12,031 Russian multiple-choice questions from Kazakhstan curricula). Models tested include GPT-4o, DeepSeek V3, YandexGPT, Llama 3.1, Qwen-2.5-7B, Gemma-2 and Kazakh-tuned 8B models. Average accuracy with English prompts: GPT-4o 76.6%, DeepSeek V3 76.9%, Llama-3.1-70B 56.2%, Qwen-2.5-7B-instruct 47.8%. The paper states models do better on Russian than Kazakh. **No Claude model was evaluated.** These are 2024-generation models and a knowledge test, not extraction or translation.
- **"Left Behind"** (arXiv 2603.21036, March 2026; one author; 50 questions; LLM-as-judge). Eight models: Claude Opus 4.5, GPT-5.2, Gemini 3 Pro, Grok 4.1, Llama 4 Maverick (grouped "English-first"), Qwen3 and DeepSeek V3.2 ("bilingual"), Aya Expanse. Grouped results only: English-first models 92.2% in English vs 88.2% in Kazakh (gap ~4 points); Qwen3 + DeepSeek V3.2 91.2% vs 79.2% (gap ~12 points). Weak evidence (small, single-author, previous model generation), but it is the only direct Kazakh comparison found, and it points to a larger Kazakh drop for the Chinese-developed models.
- **Tokenizer measurement (ours, 2026-12-12)**: the same business paragraph in three languages, counted with the published tokenizers of three open-weight models and a public OpenAI encoding:

| Tokenizer | English tok/word | Russian tok/word | Kazakh tok/word |
|---|---|---|---|
| Qwen3.8-27B | 1.14 | 1.66 | 3.00 |
| DeepSeek-V4.1-Flash | 1.14 | 1.93 | 3.52 |
| GLM-5.3-Flash | 1.14 | 1.70 | 3.61 |
| `o200k_base` (reference) | 1.13 | 1.70 | 2.10 |

  Kazakh is fragmented into roughly 2 characters per token by the three Chinese-developed tokenizers, against 3.3 characters per token for the reference encoding. That is a 40–70% token surcharge on Kazakh text relative to the reference, and it indicates thin Kazakh coverage in the vocabulary. One paragraph per language; indicative only. Claude's tokenizer was not measured (no API credentials in the research environment).
- **Russian**: the MERA benchmark (21 tasks; MERA Text 2.0 published July 2026) has a public leaderboard, but the leaderboard page did not render; per-model scores are UNVERIFIED.
- **Translation**: WMT25 general MT (preliminary automatic ranking, arXiv 2508.14909) includes English→Russian; a Tencent Hunyuan MT system ranks first (AutoRank 1.0) and Gemini 2.5 Pro scores 4.3 on that pair; rows for Claude and DeepSeek were not visible. Whether Kazakh is among the WMT25 pairs is UNVERIFIED. A multilingual study (arXiv 2510.07877) covering kk↔en with small open models reports en→kk literary BLEU of 1.3–3.3, "unusable translations"; it tested no frontier model.
- No evidence at all was found for structured extraction quality in Kazakh.

### Sources

- https://arxiv.org/html/2502.12829v2 (checked 2026-12-12)
- https://arxiv.org/html/2603.21036v1 (checked 2026-12-12)
- https://arxiv.org/html/2510.07877 (checked 2026-12-12)
- https://arxiv.org/html/2508.14909v2 (checked 2026-12-12; page truncated)
- https://aclanthology.org/2025.wmt-1.22 (checked 2026-12-12; abstract only)
- https://mera.a-ai.ru/en/text/leaderboard (checked 2026-12-12; did not render)
- Tokenizer files: `https://huggingface.co/Qwen/Qwen3.8-27B/resolve/main/tokenizer.json`, `https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1017/resolve/main/tokenizer.json`, `https://huggingface.co/zai-org/GLM-5.3-Flash/resolve/main/tokenizer.json` (downloaded and run 2026-12-12)

### Impact on design

- Build a golden set before choosing models per task: 50–100 real, de-identified proposals covering Kazakh, Russian, English and mixed speech, with human-checked cards, translations and scores.
- Kazakh is the risk language for every vendor. Per-language metrics are mandatory; an aggregate score will hide a Kazakh regression.
- Token budgets must be per language: a Kazakh transcript costs 1.5–3× the tokens of the same content in English.
- Candidate for the translation step worth one eval run: Hy-MT3 (Apache-2.0, `kk` tagged) self-hosted, against Haiku 5.5 and Sonnet 5.5.

---

## 4. Using Chinese open-weight models without sending data to China

### Findings

#### Third-party hosts (prices via OpenRouter's endpoint listing unless stated)

| Model | Host | In / Out | Notes |
|---|---|---|---|
| DeepSeek V4.1 Flash-1017 | Together, Fireworks, Parasail, Nebius | 0.30 / 1.20 | US-pinned variants 0.375–0.45 / 1.50–1.80 |
| DeepSeek V4.1 Flash-1017 | DeepInfra (fp8) | 0.098 / 0.294 | cheapest well-known host |
| DeepSeek V4.1 Flash-1017 | Google Vertex (`global`) | 0.30 / 1.20 | model IDs `deepseek-v4.1-flash-1017-maas`; `global` region only |
| DeepSeek V4-Pro-0813 | DeepInfra / Nebius / Parasail | 1.30–1.32 / 2.60–3.96 | |
| DeepSeek V3.2 | Amazon Bedrock (US regions) | 0.62 / 1.85 | AWS price page; V4 not seen in the part of the page read |
| DeepSeek V4.1 Flash, V4 Pro | Microsoft Foundry ("sold by Azure") | UNVERIFIED | listed with 1M input, tool calling, JSON |
| Qwen4-35B-A3B | DeepInfra | 0.06 / 0.36 | Apache-2.0 model |
| Qwen3.8-27B | DeepInfra / Groq / Cerebras | 0.15 / 1.875; 0.80 / 4.00 (Groq docs); 0.99 / 1.49 | |
| GLM-5.3-Flash | Fireworks, Together, DeepInfra, Parasail, Nebius | 0.15 / 0.50 | |
| GLM-5.4 | Amazon Bedrock (global / US cross-region) | 1.40 / 4.40; 1.54 / 4.84 | AWS price page |
| Kimi K3.1 Pro | Fireworks, Together, Nebius; Bedrock (Highspeed) | 2.00 / 10.00; 4.00 / 20.00 | also "sold by Azure" in Foundry |
| MiniMax M3.1-Flash | Fireworks, Together, Parasail | 0.15 / 0.60 | |

Third-party hosts price the same weights at roughly the vendor's own list price; only a few discount hosts go lower, usually with quantised weights (fp4/fp8).

#### Data policies of the hosts

- **Amazon Bedrock**: model providers have no access to the deployment accounts, "to Amazon Bedrock logs or to customer prompts and completions".
- **Microsoft Foundry, models sold by Azure** (includes DeepSeek and Kimi): prompts and completions are not available to the model provider, not used to train models, hosted in Azure. Abuse monitoring may store flagged samples for human review. "Global" deployments process in any geography; "Data Zone" keeps processing in the US or the EU.
- **Fireworks**: "does not log or store prompt or generation data for open models, without explicit user opt-in"; exceptions are the Batch API and the Responses API with `store=True`.
- **Together**: ZDR is on by default for new organisations; training is a separate opt-in.
- **DeepInfra**: inputs are not stored on disk, not used for training, not shared; bulk APIs may keep data briefly. Server locations not stated.
- **OpenRouter** (aggregator): no markup on token prices; 5.5% fee on card credit purchases; prompts are not logged unless the customer opts in; per-request `provider.zdr: true`, `data_collection: "deny"`, `only`/`order` to pin hosts; EU/US in-region routing only on Business and Enterprise plans. An endpoint with an unclear policy is treated as retaining and training.
- **SiliconFlow** appears as a host in the listings; it was not researched and should be treated as Chinese-operated until checked (UNVERIFIED).
- Reliability figures for individual hosts were not collected (UNVERIFIED). OpenRouter's listing showed 100% 30-minute uptime for most endpoints at the time of the check, which says little.

#### Self-hosting inside Kazakhstan

| Model | Parameters (Hugging Face) | Weights | Hardware class |
|---|---|---|---|
| Hy-MT3-7B (translation), Hy-MT3-1.8B | 7B, 1.8B | small; GGUF builds exist | one 24 GB GPU, or CPU |
| Qwen3.8-27B (Apache-2.0) | 27.8B | 56 GB BF16; FP8 repo published | one 48 GB GPU at FP8 |
| Qwen4-35B-A3B (Apache-2.0) | 56.8B total in safetensors | 123 GB BF16; FP8 repo published | one 80 GB GPU or two 48 GB GPUs at FP8 |
| GLM-5.3-Flash (MIT) | 321B | 657 GB | 4–8 × 80 GB GPUs |
| DeepSeek V4.1 Flash (MIT) | 763B | 511 GB | 8 × 80 GB GPUs or more |
| Kimi K3 | 2,780B | 1.56 TB | cluster; not realistic |

- Cost order of magnitude (US cloud on-demand rates as a proxy; Kazakhstan-located GPU capacity and prices were not researched, UNVERIFIED): 48 GB GPU $1.09/h ≈ **$800/month** running 24×7; 80 GB H100 $3.79/h ≈ **$2,800/month**; 8 × H100 at $4.59/GPU-h ≈ **$27,000/month**. Hardware purchase prices UNVERIFIED.
- vLLM supports constrained decoding with the xgrammar, guidance and outlines backends (`auto` by default). Requests use `structured_outputs` (`json`, `regex`, `choice`, `grammar`) or `response_format` with `json_schema`. The older `guided_*` fields are removed.

### Sources

- https://openrouter.ai/api/v1/models/deepseek/deepseek-v4.1-flash-1017/endpoints and the same path for `qwen/qwen4-35b-a3b`, `qwen/qwen3.8-27b`, `z-ai/glm-5.3-flash`, `z-ai/glm-5.2`, `moonshotai/kimi-k3.1-pro`, `minimax/minimax-m3.1-flash`, `deepseek/deepseek-v4-pro-0813` (checked 2026-12-12)
- https://openrouter.ai/docs/guides/features/zdr (checked 2026-12-12)
- https://openrouter.ai/docs/guides/routing/provider-selection (checked 2026-12-12)
- https://openrouter.ai/docs/faq (checked 2026-12-12)
- https://aws.amazon.com/bedrock/pricing/ (checked 2026-12-12; first 100,000 characters)
- https://docs.aws.amazon.com/bedrock/latest/userguide/data-protection.html (checked 2026-12-12)
- https://learn.microsoft.com/en-us/azure/ai-foundry/foundry-models/concepts/models-sold-directly-by-azure (checked 2026-12-12)
- https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/openai/data-privacy (checked 2026-12-12)
- https://docs.cloud.google.com/vertex-ai/generative-ai/docs/maas/deepseek (checked 2026-12-12)
- https://docs.fireworks.ai/guides/security_compliance/data_handling (checked 2026-12-12)
- https://docs.together.ai/docs/zero-data-retention (checked 2026-12-12)
- https://docs.deepinfra.com/account/data-privacy (checked 2026-12-12)
- https://console.groq.com/docs/models (checked 2026-12-12)
- https://docs.vllm.ai/en/latest/features/structured_outputs.html (checked 2026-12-12)
- https://lambda.com/pricing (checked 2026-12-12)

### Impact on design

- If a Chinese-developed model is ever used on real proposal content, the acceptable route is a US/EU hyperscaler catalogue (Bedrock, Foundry "sold by Azure" with Data Zone, Vertex) or a ZDR host pinned by name. Never the vendor's own endpoint, and never an aggregator with free routing.
- Self-hosting is a confidentiality and localisation tool. A single 48 GB GPU costs about $800/month, against an API bill of $3–15/month for the same steps at 200 proposals (section 7). It can never pay for itself on cost.
- A self-hosted small model in Kazakhstan (Qwen3.8-27B or Qwen4-35B-A3B on vLLM with JSON-schema constrained decoding, plus Hy-MT3 for translation and a local embedding model) is the only route that keeps strictly confidential text inside the country.

---

## 5. Legal and security considerations (flags, not legal advice)

### Findings

**Kazakhstan personal-data law** (Law No. 94-V of 21 May 2013, unofficial English translation; the copy read states amendments as of 06.12.2026):

- Article 12(2): personal data "shall be stored by the owner and/or operator, as well as by a third party in a database located in the territory of the Republic of Kazakhstan".
- Article 16(2): cross-border transfer "shall be carried out only in the case of ensuring of protection of personal data by these states in accordance with this Law".
- Article 16(3): transfer to states not ensuring protection is allowed with the consent of the data subject, under ratified international treaties, or in listed statutory cases.
- Article 16(4): transfers "may be prohibited or restricted by the Laws of the Republic of Kazakhstan".
- The law does not distinguish China from the US, EU or Singapore in the text read. Which states are treated as "ensuring protection" was not researched (UNVERIFIED).
- A law "On Artificial Intelligence" (No. 230-VIII, signed 17 November 2025, in force 18 January 2026) and a Digital Code (in force 11 July 2026) were found through search only: reports say AI systems may operate only if personal-data and confidential-information protection requirements are met, and consent duration is limited to the stated purpose. Official text not read (UNVERIFIED).

**China-specific concerns commonly raised by corporate security teams:**

- DeepSeek's own documents put storage in mainland China under PRC governing law and list model training as a purpose.
- PRC National Intelligence Law (duty of organisations to support state intelligence work), Data Security Law and Personal Information Protection Law are the usual citations. The text could not be opened today (HTTP 403); UNVERIFIED.
- Singapore- or EU-region endpoints of Chinese groups (Z.ai, Alibaba Model Studio international, Moonshot, BytePlus) change the processing location, not the corporate control. BytePlus documents cross-region spillover; Alibaba's "Global" scope has no stated boundary.

**Sanctions and export control:**

- Zhipu entities are on the US Entity List (January 2025; search result only). This restricts US-origin exports to Zhipu, not our use of its API, but group compliance should record it before contracting.
- DeepSeek's platform terms carry an export-control and sanctions clause.
- Kazakhstan is a supported region for the Claude API.

**Vendor confidentiality terms:**

- Anthropic: no training on API data without permission; no retention by default except 30 days for Fable/Mythos 5.x; ZDR by arrangement for other models; storage geo `us`. Anthropic's commercial terms were not opened (UNVERIFIED).
- Bedrock and Foundry-sold-by-Azure: model provider gets no access to prompts.
- Chinese vendors: Z.ai and Moonshot state no training on enterprise/API content and offer ZDR by agreement; Alibaba states no training; DeepSeek states training as a purpose with an opt-out right. None of the terms read contains a confidentiality undertaking comparable to a negotiated data-processing agreement.

### Sources

- https://zakon.uchet.kz/eng/docs/Z1300000094 (checked 2026-12-12; mirror of the unofficial translation). The primary copy at https://adilet.zan.kz/eng/docs/Z1300000094 failed TLS and returned only a header through the fetch tool.
- Search results for the AI law (law-firm alerts and news; not opened individually) — UNVERIFIED.
- https://www.chinalawtranslate.com/en/national-intelligence-law-of-the-p-r-c-2017/ (attempted 2026-12-12; HTTP 403) — UNVERIFIED.
- https://www.govinfo.gov/content/pkg/FR-2025-01-16/html/2025-00704.htm (found via search 2026-12-12; not opened).
- Vendor policy URLs as listed in sections 1, 2 and 4.

### Impact on design

- Primary store of personal data stays in a database in Kazakhstan. LLM calls are a cross-border transfer and need a legal basis: consent wording on the intake form covering cross-border processing by named provider classes, or removal of personal data before the call.
- Add a **pseudonymisation step before any external call**: replace names, phone numbers, IINs/BINs, e-mail addresses and addresses with stable placeholders, keep the map in the local database, re-insert after the response. This also reduces what leaves the country for confidential topics.
- Every topic carries a confidentiality level set at intake; the router refuses a provider class not allowed for that level (policy table at the end). The refusal is enforced in code, not left to prompt text.
- Log, per call: topic ID, step, provider, model ID, region, token counts, cost, content hash. No prompt bodies in logs.
- Legal counsel must confirm: status of the US/EU/Singapore/China under Article 16(2), consent wording, and whether the AI law's risk tiers apply to advisory scoring.

---

## 6. Token-efficiency engineering

### Findings

**Prompt caching (Anthropic)**

- Prefix order is tools → system → messages. Put the stable part first: system prompt, scoring rubric, few-shot anchors. Put the per-proposal text after the last breakpoint, or after a second breakpoint if several calls on the same model reuse the same document.
- A cache write happens only at a breakpoint; a changing block before it (timestamp, request ID) defeats the cache silently. Verify with `usage.cache_read_input_tokens`.
- Caches are per model and per workspace. A cascade across three models has three separate caches.
- At our volume the cross-proposal cache rarely hits. Scoring prefix of 4,000 tokens on Fable 5.2: uncached $0.032; 5-minute write $0.040; 1-hour write $0.064; read $0.0008. With 200 proposals a month (about one per working hour) a 1-hour cache needs at least two reads per write to pay; it does at ~1,000/month, not at 50.
- Caching does pay in two places: (i) batch runs that share one prefix (evals, re-scoring, catalogue translation), using the 1-hour TTL as the batch docs advise; (ii) several calls on the same model over the same document within 5 minutes.

**Batches**

- 50% off, most batches done within an hour. Use for evals, nightly re-scoring after a rubric change, digests, one-page briefs, UI catalogue translation, back-fill translations. Not for clarifying questions shown to a waiting user.

**Tiering and cascade**

- Cheap model for extraction, translation, classification; strongest only for scoring. Escalate one tier when schema validation fails twice, a required field is empty, a quote does not match the source, or the language is Kazakh and the Kazakh eval score for the cheap tier is below threshold.
- Published evidence: FrugalGPT (2023) reports matching the best single model "with up to 98% cost reduction" using an LLM cascade; RouteLLM (2024) reports cost reductions "by over 2 times in certain cases" without quality loss using a learned router. Both are English benchmark results; neither covers Kazakh or our tasks.
- Anthropic's own advice on the pricing page: start with Opus 5.5, then try a lower effort level, Sonnet 5.5 or Haiku 5.5 and "compare cost per completed task". Lower effort on one model keeps one cache; measure it before adding models.

**Input reduction**

- Parse each document once (PDF/DOCX/XLSX/PPTX → text + page/slide anchors), store the parse, never re-send the raw file.
- Cap pages and tokens per document; chunk and select passages for steps that do not need the whole deck (questions, brief). 
- Scoring needs quote fidelity. Summarise-then-score halves input but lets the scorer quote a summary instead of the source. Recommended: score on full text up to a budget (for example 40,000 tokens), select passages only above it, and always verify quotes in code.

**Output control and structured outputs**

- Set `max_tokens` per step; ask for short reasons; have quotes returned as short spans or as offsets, not paragraphs.
- Anthropic structured outputs (`output_config.format` with a JSON schema) use constrained decoding; compiled grammars are cached 24 hours; numeric and length constraints are not enforced by the grammar; schemas that are too complex return a 400.
- **Citations and structured outputs cannot be combined** (the API returns 400). For "reasons linked to quotes" choose one: (a) structured output with a `quote` string per reason, verified by exact-substring match against the stored source text; or (b) the Citations feature with a line-per-field text answer parsed in code — `cited_text` does not count as output tokens. Option (a) is provider-neutral; option (b) is Anthropic-only and cheaper in output.

**Never pay twice**

- Content hash per (step, model ID, prompt version, input hash); identical input returns the stored result.
- Translation cache keyed by (text hash, source locale, target locale, model ID).
- Translate on demand when a reader of that locale first opens the card; canonical English is produced once.
- Embed once per topic (card text), re-embed only when the card changes.
- UI catalogues: translate once per string hash in batch; a string that did not change is never re-sent.

**Budgets and telemetry**

- The token counting endpoint is free, separately rate-limited (5,000 requests/minute at the lowest tier), supports system, tools, images and base64 PDFs, and returns an estimate. Use it before each call to enforce a per-step budget and to route around the Haiku 100k threshold.
- Record `usage` from every response (input, cache write, cache read, output) with topic ID and step; compute cost from a price table kept in config; show cost per topic and per step.

### Sources

- https://platform.claude.com/docs/en/build-with-claude/prompt-caching (checked 2026-12-12)
- https://platform.claude.com/docs/en/build-with-claude/batch-processing (checked 2026-12-12)
- https://platform.claude.com/docs/en/build-with-claude/token-counting (checked 2026-12-12)
- https://platform.claude.com/docs/en/build-with-claude/structured-outputs (checked 2026-12-12)
- https://platform.claude.com/docs/en/build-with-claude/citations (checked 2026-12-12)
- https://platform.claude.com/docs/en/about-claude/pricing#cost-optimization-strategies (checked 2026-12-12)
- https://arxiv.org/abs/2305.05176 — FrugalGPT (checked 2026-12-12)
- https://arxiv.org/abs/2406.18665 — RouteLLM (checked 2026-12-12)

### Impact on design

- The biggest savings are architectural and provider-independent: tier choice per step, on-demand cached translation, hashing, and batching. They cut cost by ~70% (section 7) before any second vendor is added.
- Quote verification is code, not model trust: every quote must be an exact substring of the stored source (after whitespace normalisation), otherwise the reason is dropped or the call escalates.
- Do not design around cross-proposal prompt caching at this volume; design for it in batch jobs.

---

## 7. Cost model

### Findings

**Assumptions (every number in this block is an assumption unless a source is given)**

| # | Assumption | Value |
|---|---|---|
| A1 | Speech rate for a voice note | 130 words/minute → 3 minutes ≈ 400 words |
| A2 | Tokens per word, blended Russian/Kazakh, on the model in use | 2.5 (measured range on open tokenizers: Russian 1.7–1.9, Kazakh 3.0–3.6; Claude not measured) |
| A3 | Transcript | 400 words × 2.5 + overhead ≈ 1,200 tokens |
| A4 | 20-page PDF deck, 300 words/page | 6,000 words ≈ 15,000 tokens |
| A5 | 15-slide presentation, 80 words/slide | 1,200 words ≈ 3,000 tokens |
| A6 | Source text per heavy proposal | ≈ 20,000 tokens (rounded up from 19,200) |
| A7 | Stable prefixes | structuring 3,000; questions 1,500; scoring 4,000; translation 1,000; brief 1,500 tokens |
| A8 | Translation | 3 passes per proposal (canonical English + two reader locales), 3,300 tokens of content each, 4,000 output tokens each |
| A9 | Scoring output | 2,000 visible + thinking: 3,000 thinking in config (a), 1,500 in (b)/(c) |
| A10 | Thinking tokens on other steps | not modelled; real output on always-thinking models will be higher |
| A11 | Same token counts on every vendor | simplification; Chinese-developed tokenizers produced more Kazakh tokens in our measurement |
| A12 | Cache hits across proposals | none (section 6) |
| A13 | Embedding | 2,000 tokens at $0.07/MTok (Alibaba list price as a reference) |

**Tokens per step**

| Step | Input tokens | Output tokens |
|---|---|---|
| 1 Clean-up and structuring (prefix 3,000 + source 20,000) | 23,000 | 2,500 |
| 2 Clarifying questions (prefix 1,500 + card 1,500 + passages 3,000) | 6,000 | 300 |
| 3 Scoring on full text (prefix 4,000 + card 1,500 + source 20,000) | 25,500 | 5,000 in (a); 3,500 in (b)/(c) |
| 4 Translation, 3 passes × (4,300 in, 4,000 out) | 12,900 | 12,000 |
| 5 One-page brief (5,000 in, 800 out) + digest entries (1,000 in, 300 out) | 6,000 | 1,100 |
| 6 Embedding | 2,000 | — |
| Total, config (a) | 73,400 | 20,900 |

**Cost per proposal**

| Step | (a) all Fable 5.2, real-time | (b) Claude tiering + batching | (c) hybrid, DeepSeek V4.1 Flash at $0.30/$1.20 on a non-China host |
|---|---|---|---|
| 1 | 23,000×$8 + 2,500×$40 = $0.2840 | Haiku 5.5: 23,000×$0.10 + 2,500×$0.50 = $0.0036 | 23,000×$0.30 + 2,500×$1.20 = $0.0099 |
| 2 | 6,000×$8 + 300×$40 = $0.0600 | Sonnet 5.5: 6,000×$2 + 300×$10 = $0.0150 | 6,000×$0.30 + 300×$1.20 = $0.0022 |
| 3 | 25,500×$8 + 5,000×$40 = $0.4040 | Fable 5.2: 25,500×$8 + 3,500×$40 = $0.3440 | same as (b): $0.3440 |
| 4 | 12,900×$8 + 12,000×$40 = $0.5832 | 2 passes Haiku 5.5 ($0.0024 each) + Kazakh pass on Sonnet 5.5 ($0.0486) = $0.0535 | 12,900×$0.30 + 12,000×$1.20 = $0.0183 |
| 5 | 6,000×$8 + 1,100×$40 = $0.0920 | brief on Sonnet 5.5 batch ($0.0090) + digest on Haiku 5.5 batch ($0.0001) = $0.0091 | 6,000×$0.30 + 1,100×$1.20 = $0.0031 |
| 6 | — | $0.0001 | $0.0001 |
| **Total** | **$1.42** | **$0.43** | **$0.38** |

(All per-MTok prices divided by 1,000,000 in the arithmetic.)

**Monthly cost**

| Configuration | Per proposal | 50 / month | 200 / month | 1,000 / month |
|---|---|---|---|---|
| (a) everything on Fable 5.2 | $1.42 | $71 | $285 | $1,423 |
| (a′) everything on Opus 5.5 | $0.71 | $36 | $142 | $712 |
| (b) Claude tiering, Fable 5.2 scorer | $0.43 | $21 | $85 | $425 |
| (b′) as (b), scorer Opus 5.5 real-time, or Fable 5.2 in batch | $0.25 | $13 | $51 | $253 |
| (b″) as (b), scorer Opus 5.5 in batch | $0.17 | $8 | $33 | $167 |
| (b-min) all non-scoring steps on Haiku 5.5, Fable 5.2 scorer | $0.36 | $18 | $71 | $357 |
| (c) hybrid, DeepSeek V4.1 Flash at list ($0.30/$1.20), Fable 5.2 scorer | $0.38 | $19 | $76 | $378 |
| (c-min) hybrid, cheapest host seen ($0.098/$0.294) or Qwen4-35B-A3B ($0.06/$0.36), Fable 5.2 scorer | $0.35 | $18 | $71 | $353 |

**What the numbers say**

- The non-scoring steps cost $0.081 in (b), $0.013 if all on Haiku 5.5, $0.033 on DeepSeek V4.1 Flash at list, $0.009 on the cheapest host seen.
- Moving the non-scoring steps from the (b) mix to a Chinese-developed model saves $0.048 per proposal at list price: **$2.40/month at 50, $9.50 at 200, $48 at 1,000**.
- Against all-Haiku (b-min), DeepSeek at list price is **more expensive** by $0.021 per proposal; the cheapest host saves $0.003 per proposal: **$0.16/month at 50, $0.65 at 200, $3.20 at 1,000**.
- The scorer choice moves far more: Fable 5.2 → Opus 5.5 saves $0.172 per proposal ($34/month at 200); running scoring in batch saves the same again.
- The Kazakh translation pass on Sonnet 5.5 ($0.049) is the second-largest line in (b). If evals show Haiku 5.5 handles Kazakh, (b) falls to (b-min).
- One-off UI catalogue translation, 2,000 strings × 100 locales (2.4M input, 3.0M output tokens): Haiku 5.5 batch **$0.87**; Sonnet 5.5 batch $17.40; Fable 5.2 real-time $139; DeepSeek V4.1 Flash at list $4.32.
- Self-hosting one 48 GB GPU ≈ $800/month regardless of volume.
- A light proposal (voice note only, ~1,200 source tokens) costs a small fraction of these figures; the heavy case is deliberately pessimistic.

### Sources

- Prices: sections 1, 2 and 4.
- Tokenizer measurement: section 3.
- Anthropic tokenizer statement ("approximately 30% more tokens"): https://platform.claude.com/docs/en/about-claude/pricing (checked 2026-12-12)
- GPU hourly rates: https://lambda.com/pricing (checked 2026-12-12)

### Impact on design

- Budget on the order of **$50–100/month at 200 proposals** with the top tier as scorer. Total spend is modest in every configuration.
- First measurement task: run `count_tokens` on 20 real transcripts and decks per language against `claude-haiku-5-5` and `claude-fable-5-2`, and replace A2–A6 with measured values.
- Decide the scorer (Fable 5.2 or Opus 5.5, real-time or batch) by eval; it is the only cost decision worth a meeting.

---

## 8. Abstraction layer in TypeScript

### Findings

| Option | What it is | For | Against |
|---|---|---|---|
| Direct SDKs behind our own `LlmProvider` interface | `@anthropic-ai/sdk` for Claude; one OpenAI-compatible adapter (base URL + key) for vLLM and any Chinese-model host | Full access to caching breakpoints, Batches, token counting, citations, `inference_geo`; smallest dependency and attack surface; confidentiality policy enforced in our code | We write fallback, retry policy and cost accounting ourselves (small at 6 steps) |
| Vercel AI SDK | TypeScript library; providers for Anthropic, DeepSeek, Alibaba, Moonshot, Vertex, Together, Fireworks, DeepInfra, Groq and others; structured output through `generateText` with `Output.object({ schema })`, Zod/Valibot/JSON Schema; throws `NoObjectGeneratedError` on invalid output | One call shape across vendors; schema-first | The page read does not describe how provider differences are bridged; Batches and token counting are outside it, so the Anthropic SDK is needed anyway. Licence and current major version UNVERIFIED |
| LiteLLM proxy | Self-hosted Python gateway; MIT except the `enterprise/` directory | Many providers, budgets, key management | Extra service holding every provider key. **Two supply-chain compromises in 2026**: 24 March (PyPI 1.82.7 and 1.82.8, credential stealer, ~40 minutes live; Docker image not affected) and 21 October (PyPI 1.107.0 wheels **and** official Docker images incl. `latest`, credential stealer plus remote code loader; on proxy hosts it dumped stored provider keys) |
| OpenRouter | Hosted aggregator | One key for evals across many models; ZDR and provider pinning per request | Another processor in the data path; 5.5% credit fee; in-region routing only on Business/Enterprise; routing must be pinned to be predictable |
| Portkey gateway | MIT, TypeScript, self-hostable; fallbacks, retries, load balancing, caching, guardrails | Mature gateway features | Another moving part; unnecessary for six pipeline steps and a few hundred calls a day |

**Recommendation: direct SDKs behind a thin `LlmProvider` interface.** Reasons: Anthropic is the primary provider and the valuable features (Batches, caching control, token counting, citations) are Anthropic-specific; the second provider class needs only one OpenAI-compatible adapter; the confidentiality gate must live in our code; a gateway adds a credential-holding component that has been compromised twice this year in its most popular implementation. The Vercel AI SDK is an acceptable second choice if the team already uses it; OpenRouter is acceptable for evals on synthetic or de-identified data only.

Shape of the interface:

- `complete({ task, input, schema, confidentiality, budget })` → `{ data, usage, costUsd, provider, modelId }`.
- Per-task config table: `task → [{ providerClass, modelId, effort, maxOutputTokens, batchable }]` in fallback order, plus `allowedConfidentiality` per provider class. The router filters by confidentiality first, then walks the list.
- Fallback triggers: HTTP 429/5xx/timeout after SDK retries, `stop_reason: "refusal"`, schema validation failure after one repair attempt, quote verification failure.

Structured-output differences:

- One Zod schema per task is the single source of truth; JSON Schema is generated from it.
- Anthropic adapter: `output_config.format` (JSON schema, constrained). Constraints the grammar does not enforce (min/max, lengths) are checked by Zod afterwards.
- OpenAI-compatible adapter, per host capability flag: `response_format: json_schema` where supported (vLLM, most third-party hosts listed with structured outputs); otherwise JSON mode with the schema in the prompt.
- Every adapter validates with Zod, makes one repair attempt with the validation error, then fails over. An empty or whitespace-only body (documented DeepSeek JSON-mode behaviour) counts as a validation failure.
- Keep schemas flat with few optional fields; Anthropic rejects schemas that are too complex to compile.

How evals guard a provider or model switch:

- Golden set per task and language (section 3), stored with expected outputs and human scores.
- Metrics: schema-valid rate; field-level precision/recall for extraction; quote exact-match rate; translation quality (chrF plus human spot-check for Kazakh); rank agreement of scores with the human panel; cost and latency per item.
- A config change (model ID, provider, prompt version, effort) merges only if the eval run passes thresholds per language. Run evals through the Batch API.
- Pin exact model IDs; run a new model in shadow mode on live traffic before switching; keep the previous config for rollback.

### Sources

- https://ai-sdk.dev/providers/ai-sdk-providers (checked 2026-12-12)
- https://ai-sdk.dev/docs/ai-sdk-core/generating-structured-data (checked 2026-12-12)
- https://github.com/BerriAI/litellm/blob/main/LICENSE (checked 2026-12-12)
- https://docs.litellm.ai/blog/security-update-march-2026 (checked 2026-12-12)
- https://www.stepsecurity.io/blog/litellm-1-107-0-compromised-pypi-backdoored-wheels-credential-stealer (checked 2026-12-12; third-party security analysis)
- https://github.com/Portkey-AI/gateway (checked 2026-12-12)
- https://openrouter.ai/docs/faq and https://openrouter.ai/docs/guides/routing/provider-selection (checked 2026-12-12)
- https://api-docs.deepseek.com/guides/json_mode (checked 2026-12-12)
- https://docs.vllm.ai/en/latest/features/structured_outputs.html (checked 2026-12-12)

### Impact on design

- Two adapters (Anthropic, OpenAI-compatible), one router, one price table, one eval harness. No gateway service in the first release.
- Provider keys live in the application's secret store only; no third component holds them.
- Adding a model later is a config row plus an eval run, not a code change.

---

## Recommended routing policy

Provider classes:

- **P1** Claude via first-party API (US/global), ZDR-eligible models under a ZDR arrangement where required.
- **P2** Claude via a hyperscaler region (Bedrock, Vertex, Foundry) — same models, used as outage fallback.
- **P3** Chinese-developed open-weight model on a US/EU hyperscaler catalogue or a named ZDR host (pinned; no free routing).
- **P4** Self-hosted open-weight model on GPUs in Kazakhstan.
- **P5** Chinese-operated endpoints, any region (DeepSeek, Alibaba Model Studio, Moonshot, Z.ai, MiniMax, BytePlus, Tencent, Baidu, StepFun, SiliconFlow).

Allowed classes by confidentiality level:

| Level | Allowed | Conditions |
|---|---|---|
| Normal | P1, P2; P3 only after passing evals | Personal data pseudonymised before the call; consent wording in place |
| Confidential | P1 with ZDR (so Opus 5.5 / Sonnet 5.5 / Haiku 5.5, not Fable 5.2), P2 | Pseudonymisation mandatory; no aggregators; no P3 |
| Strictly confidential | P4 only by default | External processing only with the owner's written decision per topic, then P1 with ZDR on pseudonymised text; scoring may be marked "local model, lower confidence" |
| Public strings only (UI catalogues, no proposal content) | P1; P3 and P5 permitted | Nothing derived from proposals |

Task routing:

| Task | Primary model class | Levels | Escalation / fallback |
|---|---|---|---|
| Clean-up and structuring into a card | Haiku 5.5 (P1) | normal, confidential | schema or required-field failure → Sonnet 5.5; outage → P2; strictly confidential → P4 (Qwen3.8-27B or Qwen4-35B-A3B on vLLM) |
| Clarifying questions (max 3) | Sonnet 5.5 (P1); try Haiku 5.5 in evals | normal, confidential | outage → P2; strictly confidential → P4 |
| Advisory scoring with quoted reasons | Opus 5.5 or Fable 5.2 (P1), chosen by eval; batch where a delay of up to an hour is acceptable | normal: either; confidential: Opus 5.5 under ZDR | quote mismatch → one retry, then flag for human; outage → P2 or queue; strictly confidential → P4 with a "not scored by the primary model" label, or human-only |
| Translation to canonical English and reader locales | Haiku 5.5 (P1), on demand, cached; Kazakh on Sonnet 5.5 until evals clear Haiku 5.5 | normal, confidential | low eval confidence for a locale → Sonnet 5.5; strictly confidential → P4 (Hy-MT3 or the local Qwen) |
| UI catalogue translation ("all world languages") | Haiku 5.5 batch (P1) | public strings | rare locales that fail spot checks → Sonnet 5.5 batch |
| Digests, reminders, one-page briefs | reminders templated without an LLM; digests Haiku 5.5 batch; briefs Sonnet 5.5 batch | normal, confidential | strictly confidential topics appear in digests by title only |
| Embeddings for duplicate search | open-weight multilingual embedding model self-hosted in Kazakhstan (P4), model to be chosen by a duplicate-detection eval | all levels | hosted embedding API only for normal level |

---

## Deviations from the owner's assumption

The assumption: connecting cheaper Chinese-developed models "where possible" reduces cost. Findings against it:

1. **There is no cheaper tier to move to.** Claude Haiku 5.5 is $0.10/$0.50. The Chinese "flash" models are $0.15/$0.47–0.60 (DeepSeek $0.30/$1.20 during Kazakhstan working hours). Only very small models ($0.05–0.07 in, $0.28–0.40 out) and discount hosts are lower.
2. **The saving is immaterial.** Replacing every non-scoring step with a Chinese-developed model saves between −$4 and +$10 per month at 200 proposals, and at most ~$48 per month at 1,000. Against a pure-Haiku baseline the saving is under $1 per month at 200.
3. **The cost sits in scoring**, which the owner wants on the strongest model. Scorer choice and batching change the bill by $34–70 per month at 200 proposals — five to fifty times the effect of adding a second vendor.
4. **The added risk is real**: a second data processor and contract; first-party endpoints in mainland China or under Chinese corporate control; weaker structured-output guarantees (DeepSeek: JSON mode only); 40–70% more tokens on Kazakh text in our tokenizer check; one weak study pointing to a larger Kazakh quality drop for Qwen and DeepSeek than for US frontier models; no published Kazakh evidence for the current generation.
5. **Chinese flagships are not cheap either**: Kimi K3.1 Pro lists at $2/$10 (Sonnet 5.5 price) and $4/$20 on Bedrock.
6. **Where Chinese open-weight models do earn a place**: self-hosted in Kazakhstan for strictly confidential topics (Apache-2.0 Qwen models, Hy-MT3 for translation). That costs about $800/month for one GPU and is justified by confidentiality and data localisation, not by savings.

Proposed wording for the decision: "Claude is the only external provider in release 1. The provider interface supports an OpenAI-compatible second class. A Chinese-developed open-weight model is added only (a) self-hosted for strictly confidential topics, or (b) on a non-Chinese host after it beats the Claude tier on our Kazakh/Russian evals at lower cost."

---

## Open questions / unverified

Not verified from a primary source today:

- Moonshot Kimi first-party price table (page rendered empty); $2/$10 is OpenRouter's listing of the Moonshot endpoint.
- Third-party host prices (Together, Fireworks, DeepInfra, Parasail, Nebius, Cerebras) — read from OpenRouter's API, not the hosts' pages. Foundry prices for DeepSeek/Kimi not read. Bedrock page read only in part.
- MiniMax API base URLs, hosting location and data terms; BytePlus data-processing terms; Alibaba contracting entity and retention period; hosting country for Moonshot.
- Tencent, Baidu, StepFun, 01.AI: OpenRouter prices only; no vendor pages opened. SiliconFlow ownership and policy.
- MERA leaderboard scores; WMT25 final human ranking and whether Kazakh is a WMT25 pair.
- Any Kazakh quality evidence for current-generation models (none found).
- Claude token counts for Russian and Kazakh text (no API credentials available; assumption A2).
- Kazakhstan law: primary adilet.zan.kz copy not readable (TLS failure), mirror used; AI law and Digital Code text not read; which countries count as "ensuring protection" under Article 16(2).
- PRC National Intelligence Law text (HTTP 403); US Entity List notice (search result only).
- Anthropic commercial terms (confidentiality clause) and the ZDR contracting process and eligibility for a Kazakhstan-based customer.
- Voyage AI prices; choice of embedding model; quality of any embedding model on Kazakh duplicates.
- GPU purchase prices; availability and price of GPU capacity physically in Kazakhstan.
- Vercel AI SDK licence, current major version, and how it bridges providers without native JSON-schema output.
- Host reliability/uptime history.
- The Anthropic API behaviour notes taken from the bundled SDK reference (forced `tool_choice` rejection, always-on thinking) were not re-opened on the live docs today.

Questions for the owner or counsel:

1. Is Fable 5.2's mandatory 30-day retention acceptable for normal-level topics, or should Opus 5.5 under ZDR be the scorer everywhere?
2. May scoring run in batch (result usually within an hour, worst case 24 hours)?
3. Is one GPU server in Kazakhstan (≈ $800/month rented equivalent) justified for strictly confidential topics, or are those topics handled without an LLM?
4. Consent wording and legal basis for cross-border processing in the US; position on Singapore/EU-region endpoints of Chinese groups.
5. Which reader locales actually need proposal translation (the model assumes two beyond canonical English)?
