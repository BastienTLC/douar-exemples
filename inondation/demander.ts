// Demander à un service ouvert (IGN, ISRIC) sans rester pendu à une réponse perdue. Marche aussi dans un fil ouvrier.

/** Une réponse sans nouvelles au bout de ce temps (ms) est redemandée à côté : le service de l'IGN en oublie parfois une. */
const RELANCE = 6_000;
/** Une réponse et son corps, de la première des deux demandes qui aboutit. La seconde évite le cache : le navigateur la ferait attendre derrière l'autre. */
export function demander(url: string, delai: number, signal?: AbortSignal): Promise<Response> {
  const fin = new AbortController(), stop = AbortSignal.any([fin.signal, AbortSignal.timeout(delai), ...(signal ? [signal] : [])]);
  const une = async (cache: RequestCache = 'default') => { const r = await fetch(url, { signal: stop, cache }); return new Response(await r.arrayBuffer(), { status: r.status, headers: r.headers }); };
  return new Promise<Response>((ok, non) => {
    let enCours = 1, relance = 0 as unknown as ReturnType<typeof setTimeout>;
    const rate = (e: unknown) => { if (!--enCours) { clearTimeout(relance); non(e); } }, gagne = (r: Response) => { clearTimeout(relance); ok(r); fin.abort(); };
    relance = setTimeout(() => { enCours++; une('no-store').then(gagne, rate); }, RELANCE);
    une().then(gagne, rate);
  });
}
