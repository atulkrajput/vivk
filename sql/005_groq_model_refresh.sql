-- Groq has shut down every model seeded by 003_groq_models.sql except openai/gpt-oss-20b
-- (https://console.groq.com/docs/deprecations). Turn those off and add GPT-OSS 120B for paid tiers.
-- Run this again if 003 is ever re-run, because 003 turns the old models back on.
USE vivk;

UPDATE groq_models SET is_active = 0, is_default_free = 0, is_default_pro = 0
WHERE id IN (
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'meta-llama/llama-4-maverick-17b-128e-instruct',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'qwen-qwq-32b',
  'deepseek-r1-distill-llama-70b',
  'gemma2-9b-it',
  'mistral-saba-24b'
);

-- max_output_tokens is VIVK's own cap (same as the Business limit); the model allows 65536
INSERT INTO groq_models (
  id, display_name, provider, category, context_window, max_output_tokens,
  speed_rating, quality_rating,
  cost_per_million_input, cost_per_million_output,
  score_general_chat, score_coding, score_creative_writing, score_reasoning, score_summarization, score_translation,
  tier_free, tier_pro, tier_business,
  is_active, is_default_free, is_default_pro, priority_order,
  requests_per_minute, tokens_per_minute
) VALUES
('openai/gpt-oss-120b', 'GPT-OSS 120B', 'groq', 'reasoning', 131072, 8192,
 'fast', 'high',
 0.33, 0.71,
 9, 8, 8, 9, 9, 8,
 0, 1, 1,
 1, 0, 1, 2,
 30, 6000)
ON DUPLICATE KEY UPDATE is_active = 1, is_default_pro = 1;
