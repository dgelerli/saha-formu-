/**
 * Cloudflare Worker: Saha Gözlem Formu - Gemini Vision Köprüsü
 *
 * Kurulum:
 * 1. Cloudflare Dashboard -> Workers & Pages -> Create Worker -> Bu kodu yapıştırıp Deploy edin.
 * 2. Worker Settings -> Variables and Secrets -> Secret olarak:
 *    - GEMINI_API_KEY = Google AI Studio'dan aldığınız anahtar
 *    (İsteğe bağlı) GEMINI_MODEL = gemini-3.8-flash (varsayılan) veya gemini-3.5-flash-lite
 *    (İsteğe bağlı) APP_TOKEN = kendi belirleyeceğiniz kısa bir şifre (boş bırakırsanız kontrol etmez)
 * 3. Worker'ın https://....workers.dev adresini uygulamadaki Ayarlar -> Yapay zekâ (Worker) URL alanına yapıştırın.
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-App-Token",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS },
  });
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }
    if (request.method !== "POST") {
      return json({ error: "Sadece POST istekleri kabul edilir." }, 405);
    }

    if (!env.GEMINI_API_KEY) {
      return json({ error: "Worker'da GEMINI_API_KEY secret tanımlı değil." }, 500);
    }
    if (env.APP_TOKEN && request.headers.get("X-App-Token") !== env.APP_TOKEN) {
      return json({ error: "Yetkisiz istek (token eşleşmiyor)." }, 401);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Geçersiz JSON gövdesi." }, 400);
    }

    const { imageBase64, mimeType = "image/jpeg", tag = "Dolap", categories = [] } = body;
    if (!imageBase64 || !Array.isArray(categories) || !categories.length) {
      return json({ error: "imageBase64 ve categories alanları zorunludur." }, 400);
    }

    const catGuide = categories
      .map((c) => {
        const opts = c.yn ? ["Var"] : (c.b || []).filter((x) => x !== "Diğer");
        return `- index ${c.i}: "${c.n}" -> izin verilen değerler: ${opts.join(", ")}`;
      })
      .join("\n");

    const prompt = [
      `Sen bir içecek saha denetim asistanısın. Bu bir "${tag}" fotoğrafıdır.`,
      "Fotoğrafta NET olarak gördüğün içecek marka ve kategorilerini tespit et.",
      "Kurallar:",
      "- Emin olmadığın veya görünmeyen hiçbir ürünü tahmin etme.",
      "- Yalnızca aşağıdaki kategori indexleri ve izin verilen değerleri kullan.",
      "- 'Yok' yazma; sadece gerçekten gördüğün ürünleri listele.",
      "- Çıktı sadece geçerli JSON olsun. Biçim:",
      '{"detected": {"0": ["Frutti"], "1": ["Uludağ", "Beypazarı"]}, "note": "kısa gözlem"}',
      "",
      "Kategoriler:",
      catGuide,
    ].join("\n");

    const model = env.GEMINI_MODEL || "gemini-3.8-flash";
    const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

    try {
      const apiRes = await fetch(apiUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": env.GEMINI_API_KEY,
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                { inline_data: { mime_type: mimeType, data: imageBase64 } },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.1,
          },
        }),
      });

      const apiData = await apiRes.json();
      if (!apiRes.ok) {
        const msg = apiData?.error?.message || "Gemini API hatası";
        return json({ error: msg }, apiRes.status);
      }

      const rawText = apiData?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
      let parsed;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return json({ detected: {}, note: "JSON ayrıştırılamadı", raw: rawText });
      }

      return json({
        detected: parsed.detected || {},
        note: parsed.note || "",
        model,
      });
    } catch (err) {
      return json({ error: "Bağlantı hatası: " + (err?.message || "bilinmeyen") }, 502);
    }
  },
};
