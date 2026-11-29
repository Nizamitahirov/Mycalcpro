// Maya (MyAI) - Groq API proxy.
// GROQ_API_KEY mühit dəyişəni Vercel-də təyin olunmalıdır.
// Groq retires models from time to time (e.g. the Llama 3.x chat models).
const FALLBACK_MODELS = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'];

function isModelUnavailable(status, data) {
    const err = (data && data.error) || {};
    const text = `${err.code || ''} ${err.type || ''} ${err.message || ''}`.toLowerCase();
    return status === 404 || /model_not_found|model_decommissioned|does not exist|decommissioned|not supported/.test(text);
}

export default async function handler(req, res) {
    if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed' });
        return;
    }

    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
        res.status(500).json({ error: 'GROQ_API_KEY mühit dəyişəni təyin olunmayıb.' });
        return;
    }

    const { messages, tools } = req.body || {};
    if (!Array.isArray(messages) || messages.length === 0 || messages.length > 80) {
        res.status(400).json({ error: 'Yanlış sorğu formatı.' });
        return;
    }

    // MAYA_MODEL (Vercel env) is tried first; if Groq reports that a model
    // does not exist or was retired, the next fallback is used instead.
    const models = [...new Set([process.env.MAYA_MODEL, ...FALLBACK_MODELS].filter(Boolean))];

    try {
        let lastStatus = 502, lastError = 'AI xidmətində xəta.';
        for (const model of models) {
            const upstream = await fetch('https://api.groq.com/openai/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${apiKey}`,
                },
                body: JSON.stringify({
                    model,
                    messages,
                    tools: Array.isArray(tools) ? tools : undefined,
                    tool_choice: 'auto',
                    temperature: 0.2,
                    max_tokens: 700,
                }),
            });

            const data = await upstream.json().catch(() => ({}));
            if (upstream.ok) {
                res.status(200).json(data);
                return;
            }
            lastStatus = upstream.status;
            lastError = (data && data.error && data.error.message) || 'AI xidmətində xəta.';
            if (!isModelUnavailable(upstream.status, data)) break;
        }
        res.status(lastStatus).json({ error: lastError });
    } catch (e) {
        res.status(502).json({ error: 'AI xidmətinə qoşulmaq mümkün olmadı.' });
    }
}
