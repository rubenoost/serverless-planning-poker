export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/api/turn") return new Response(null, { status: 404 });
    if (request.method !== "POST") {
      return new Response(null, { status: 405, headers: { Allow: "POST" } });
    }
    if (request.headers.get("Origin") !== url.origin) return new Response(null, { status: 403 });
    if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return new Response(null, { status: 503 });

    // Allow an entire team to join from the same office network.
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const { success } = await env.TURN_LIMITER.limit({ key: ip });
    if (!success) return new Response(null, { status: 429 });

    try {
      const response = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ ttl: 4 * 60 * 60 }),
          signal: AbortSignal.timeout(3000),
        },
      );
      if (!response.ok) return new Response(null, { status: 502 });

      const { iceServers } = await response.json();
      if (!Array.isArray(iceServers) || !iceServers.length)
        return new Response(null, { status: 502 });
      return Response.json({ iceServers }, { headers: { "Cache-Control": "no-store" } });
    } catch {
      return new Response(null, { status: 502 });
    }
  },
};
