// AlaSQL on the server reads only the tables it is handed.
//
// LOCAL_ENGINE=alasql runs BI refreshes, prep flows and the agents' sql_query
// tool on AlaSQL, behind the same read-only check as DuckDB. That check reads
// SQL, and `SELECT * FROM TXT('x')` is a SELECT. AlaSQL's FROM functions read
// files and URLs (TXT, CSV, JSON, XLSX, … and TABLETOP and METEOR, which
// fetch). They read asynchronously, and the Node build's file reader then
// throws from its callback ("error is not a function"): an uncaught exception
// that stopped the server process for everyone, whatever file was named. A
// URL had the server send the request first.
//
// Nothing here needs them: the tables arrive as rows. So every FROM function
// but the in-memory ones, and every INTO function, is replaced with one that
// refuses before anything is read, on the one AlaSQL module the server
// loads (prep.server.ts, refresh.server.ts and localEngine.server.ts share
// it through Node's module cache).

/** FROM functions that read nothing but their arguments. */
const IN_MEMORY_FROM = new Set(["INFORMATION_SCHEMA", "RANGE", "UNNEST"]);

type AlasqlRegistries = {
  from?: Record<string, unknown>;
  into?: Record<string, unknown>;
};

const sandboxed = new WeakSet<object>();

/** Replace AlaSQL's file and URL readers and writers; returns the same module. */
export function sandboxAlasql<T extends object>(alasql: T): T {
  if (sandboxed.has(alasql)) return alasql;
  const { from = {}, into = {} } = alasql as T & AlasqlRegistries;
  for (const name of Object.keys(from)) {
    if (IN_MEMORY_FROM.has(name)) continue;
    from[name] = () => {
      throw new Error(
        `${name}() reads a file or a URL, which SQL here cannot do: query the datasets by name`,
      );
    };
  }
  for (const name of Object.keys(into)) {
    into[name] = () => {
      throw new Error(`INTO ${name}() writes a file, which SQL here cannot do`);
    };
  }
  sandboxed.add(alasql);
  return alasql;
}
