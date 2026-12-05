// Which people the list draws. All of them arrive and the search covers all of them, but a college
// of thousands would make a phone crawl, so at most SHOWN_MAX rows are drawn and the screen says
// how many more a search reaches.
export const SHOWN_MAX = 200;

export function peopleShown<T extends { name: string; email: string; urn: string | null }>(
  people: T[],
  search: string,
): { rows: T[]; matched: number } {
  const needle = search.trim().toLowerCase();
  const matches = needle
    ? people.filter((x) =>
        [x.name, x.email, x.urn ?? ''].some((v) => v.toLowerCase().includes(needle)),
      )
    : people;
  return { rows: matches.slice(0, SHOWN_MAX), matched: matches.length };
}
