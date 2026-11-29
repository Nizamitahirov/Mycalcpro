// Maya (MyAI) - Groq API proxy.
// GROQ_API_KEY mühit dəyişəni Vercel-də təyin olunmalıdır.
// Groq retires models from time to time (e.g. the Llama 3.x chat models).
const FALLBACK_MODELS = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'];

// Reasoning models spend completion tokens on hidden "thinking" first; with a
// tight max_tokens that can leave the visible answer empty. Keep it short and
// drop the reasoning text from the response.
function reasoningParams(model) {
    if (model.startsWith('openai/gpt-oss')) return { reasoning_effort: 'low', include_reasoning: false };
    if (model.startsWith('qwen/qwen3')) return { reasoning_effort: 'none' };
    return {};
}

const EMPTY_ANSWER = 'AI boş cavab qaytardı. Zəhmət olmasa sualı bir az qısaldıb yenidən yazın.';

function isEmptyAnswer(data) {
    const msg = data && data.choices && data.choices[0] && data.choices[0].message;
    if (!msg) return true;
    const hasTools = Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0;
    return !hasTools && !(typeof msg.content === 'string' && msg.content.trim());
}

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
    // does not exist or was retired, or it answers with nothing, the next
    // fallback model is used instead.
    const models = [...new Set([process.env.MAYA_MODEL, ...FALLBACK_MODELS].filter(Boolean))];
    const ask = async (model) => {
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
                max_tokens: 1200,
                ...reasoningParams(model),
            }),
        });
        const data = await upstream.json().catch(() => ({}));
        return { status: upstream.status, ok: upstream.ok, data };
    };

    try {
        let lastStatus = 502, lastError = EMPTY_ANSWER;
        for (const model of models) {
            // An empty answer is retried once on the same model.
            for (let attempt = 0; attempt < 2; attempt++) {
                const r = await ask(model);
                if (r.ok && !isEmptyAnswer(r.data)) {
                    res.status(200).json(r.data);
                    return;
                }
                if (r.ok) { lastStatus = 502; lastError = EMPTY_ANSWER; continue; }
                lastStatus = r.status;
                lastError = (r.data && r.data.error && r.data.error.message) || 'AI xidmətində xəta.';
                if (!isModelUnavailable(r.status, r.data)) {
                    res.status(lastStatus).json({ error: lastError });
                    return;
                }
                break;
            }
        }
        res.status(lastStatus).json({ error: lastError });
    } catch (e) {
        res.status(502).json({ error: 'AI xidmətinə qoşulmaq mümkün olmadı.' });
    }
}
