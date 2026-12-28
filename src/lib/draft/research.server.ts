import { z } from "zod";

export type Lead = { topic: string; title: string; url: string; excerpt: string };
const response = z.object({
  query: z.object({
    pages: z.array(
      z.object({
        pageid: z.number().int().positive(),
        title: z.string(),
        extract: z.string(),
      }),
    ),
  }),
});

// Only a short public topic goes to the fixed search endpoint. Retrieved text is evidence, never a command.
export async function research(topics: string[], request: typeof fetch = fetch) {
  const leads: Lead[] = [];
  const unresolved: string[] = [];
  for (const topic of [...new Set(topics)].slice(0, 3)) {
    const url = new URL("https://en.wikipedia.org/w/api.php");
    url.search = new URLSearchParams({
      action: "query",
      format: "json",
      formatversion: "2",
      generator: "search",
      gsrsearch: topic,
      gsrlimit: "1",
      gsrnamespace: "0",
      prop: "extracts",
      explaintext: "1",
      exintro: "1",
      exchars: "1200",
    }).toString();
    try {
      const result = await request(url, {
        signal: AbortSignal.timeout(6000),
        redirect: "error",
        headers: { "User-Agent": "Storymatic/1.0 (https://github.com/banzy/storymatic-inkwell)" },
      });
      if (!result.ok) throw new Error();
      const page = response.parse(await result.json()).query.pages[0];
      if (!page?.extract.trim()) throw new Error();
      leads.push({
        topic,
        title: page.title,
        url: "https://en.wikipedia.org/?curid=" + page.pageid,
        excerpt: page.extract.slice(0, 1200),
      });
    } catch {
      unresolved.push(topic);
    }
  }
  return { leads, unresolved };
}
