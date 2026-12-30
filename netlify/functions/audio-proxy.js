/**
 * Netlify Function: Secure Formula 1 Team Radio MP3 Proxy
 * Allows in-browser Whisper AI transcription without CORS blocks on Netlify.
 */
const ALLOWED_PREFIX = 'https://livetiming.formula1.com/static/';

exports.handler = async (event) => {
  const targetUrl = (event.queryStringParameters?.url || '').trim();

  if (!targetUrl.startsWith(ALLOWED_PREFIX) || !targetUrl.toLowerCase().endsWith('.mp3')) {
    return {
      statusCode: 403,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Only official Formula 1 Team Radio MP3 URLs are allowed' }),
    };
  }

  try {
    const res = await fetch(targetUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; F1Canli/1.0)' },
    });

    if (!res.ok) {
      return {
        statusCode: res.status,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: `Upstream HTTP ${res.status}` }),
      };
    }

    const buffer = Buffer.from(await res.arrayBuffer());
    return {
      statusCode: 200,
      isBase64Encoded: true,
      headers: {
        'Content-Type': res.headers.get('content-type') || 'audio/mpeg',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=86400',
      },
      body: buffer.toString('base64'),
    };
  } catch (err) {
    return {
      statusCode: 502,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: err.message || 'Proxy error' }),
    };
  }
};
