import Anthropic from '@anthropic-ai/sdk';

// Pide a Claude que pase en limpio un texto. La clave es la de la propia persona y vive solo en su teléfono.
window.pideAClaude = async (clave, prompt, { signal, onText } = {}) => {
  const client = new Anthropic({ apiKey: clave, dangerouslyAllowBrowser: true });
  try {
    const stream = client.beta.messages.stream({
      model: 'claude-opus-5-6',
      max_tokens: 64000,
      output_config: { effort: 'low' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages: [{ role: 'user', content: prompt }],
    }, { signal });
    let text = '';
    stream.on('text', d => { text += d; onText?.({ text, delta: d }); });
    const m = await stream.finalMessage();
    if (m.stop_reason === 'refusal') throw { code: 'refusal' };
    return { text: m.content.filter(b => b.type === 'text').map(b => b.text).join(''), truncated: m.stop_reason === 'max_tokens' };
  } catch (e) {
    if (e?.code) throw e;
    if (e instanceof Anthropic.APIUserAbortError) throw { code: 'cancelado' };
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw { code: 'clave' };
    if (e instanceof Anthropic.RateLimitError) throw { code: 'rate_limited' };
    if (e instanceof Anthropic.APIConnectionError) throw { code: 'sin_conexion' };
    if (e instanceof Anthropic.APIError && e.status === 402) throw { code: 'saldo' };
    if (e instanceof Anthropic.BadRequestError) throw { code: 'solicitud' };
    throw { code: 'otro' };
  }
};
