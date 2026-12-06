// Log lines outside the API's request logger (the worker, start-up, the pool): JSON, with pino's
// level numbers like the API's, so a newline inside a message cannot split or fake a line, and
// the operator's alerts read one format (ASVS V16.2.4, V16.4.1). Ids only, never names, emails
// or content.
const line = (level: number, msg: string) => JSON.stringify({ level, time: Date.now(), msg });

export const log = {
  info: (msg: string) => console.log(line(30, msg)),
  error: (msg: string) => console.error(line(50, msg)),
};
