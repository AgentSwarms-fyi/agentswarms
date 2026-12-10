import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  DocLink,
  DocsHeader,
  FieldList,
  H2,
  NextPrev,
  P,
  Prereqs,
  Shot,
  Steps,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/lakehouse_/querying")({
  head: () => ({
    meta: [
      { title: "Querying the lakehouse — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Querying files already in your data lake, making queries fast, and running a query on a Spark cluster.",
      },
      { property: "og:title", content: "Querying the lakehouse — AgentSwarms Documentation" },
      { property: "og:description", content: "The data lake in place, fast queries, and Spark." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/lakehouse/querying" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/lakehouse/querying" }],
  }),
  component: LakehouseQueryingPage,
});

function LakehouseQueryingPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Querying the lakehouse"
        description="Querying files already in your data lake, making queries fast, and running a query on a Spark cluster."
      />
      <P>
        Part of the <DocLink to="/docs/lakehouse">Lakehouse</DocLink> guide. Getting answers out of
        it, and getting them quickly.
      </P>

      <H2 id="querying-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A signed-in account. The lakehouse is part of every install, with its catalog and
            bundled object store; see the <DocLink to="/docs/lakehouse">Lakehouse overview</DocLink>{" "}
            for what it is.
          </>,
          <>
            To query files in place, an object-storage source of your own, crawled in the{" "}
            <DocLink to="/docs/data/catalog">Data Catalog</DocLink>: a mount lists the datasets the
            crawl found.
          </>,
          <>
            To run a query on Spark, a Spark engine set up under Admin → Developer runtime (the one{" "}
            <DocLink to="/docs/etl/running" hash="engines">
              ETL pipelines
            </DocLink>{" "}
            use).
          </>,
        ]}
      />

      <H2 id="lake">Querying your data lake</H2>
      <P>
        <strong>Mount data lake</strong> turns a crawled object-storage source into a read-only
        schema — one view per dataset, reading the files in place. Nothing is copied, and you can
        join lake files against lakehouse tables in one query (
        <C>FROM analytics.orders_rollup r LEFT JOIN raw_lake.orders o …</C>). The file-reading calls
        live inside server-authored view bodies, so user SQL never names a path, and each
        mount&apos;s credential is scoped to its own bucket. Mounts are read-only — writes are
        refused with a message saying why. Crawl the source in the Data Catalog first; that is where
        the dataset list comes from.
      </P>

      <Shot
        src="/docs-shots/lakehouse/mount.png"
        alt="The Mount a data lake dialog: a Storage source picker reading Choose a crawled source, Mount as schema with raw_lake, and a Mount button"
        width={448}
        height={332}
        caption="Mount data lake. The source list holds the object-storage sources crawled in the Data Catalog; each of their datasets becomes a read-only view in the schema you name."
      />
      <Steps
        items={[
          {
            title: "Open the dialog",
            body: (
              <>
                On the <strong>Lakehouse</strong> page, press <strong>Mount data lake</strong>.
              </>
            ),
          },
          {
            title: "Choose the source and name the schema",
            body: "Pick the storage source; the schema name is filled in from it, and you can change it (the fields are below).",
          },
          {
            title: "Mount",
            body: (
              <>
                Press <strong>Mount</strong>. The message says how many tables were mounted and how
                many datasets were skipped; query them as <C>schema.dataset</C>.
              </>
            ),
          },
        ]}
      />
      <FieldList
        items={[
          {
            name: "Storage source",
            required: true,
            body: "One of your crawled object-storage sources, listed with how many datasets its crawl found.",
          },
          {
            name: "Mount as schema",
            required: true,
            default:
              "The source's name, in lowercase with _ for anything else, cut to 40 characters",
            limits: "Starts with a letter; lowercase letters, digits and _; at most 63 characters",
            example: <C>raw_lake</C>,
            body: "The schema the views appear under. Queries name the tables through it.",
          },
        ]}
      />

      <H2 id="fast">Making queries fast</H2>
      <P>
        <strong>Partition</strong> on a table&apos;s toolbar picks up to four keys; DuckLake then
        writes one file set per partition value, so a query filtering on those columns opens only
        the matching files. A key is a column&apos;s value or the column through a transform: the{" "}
        <C>day</C>, <C>month</C>, <C>year</C> or <C>hour</C> of a date or timestamp, or a{" "}
        <C>bucket(N)</C> hash of anything. Partition a timestamp by its day, never by its value, and
        a high-cardinality id by a bucket: a key with a value per row writes a file per row and
        makes everything slower. A VARIANT, a nested value or a blob cannot be a key. While you pick
        keys the dialog counts the partitions today&apos;s rows would fall in and how big each would
        be, and warns when a spec cuts the table into many small ones: DuckLake writes a file per
        partition an insert touches, so on object storage such a spec makes every insert slow
        (measured: <C>day(ts), bucket(16, id)</C> on a 498-row table made 263 partitions, and
        re-inserting its rows took 150 s). It applies to files written from then on, so run
        maintenance or rewrite the table to re-lay what already exists. The badge reads back from
        DuckLake&apos;s own catalog, transforms included, so partitioning applied from the SQL
        editor shows up here too.
      </P>
      <FieldList
        items={[
          {
            name: "A column (each key)",
            required: true,
            limits: "Up to 4 keys, in the order picked; any column the table has, by its own name",
            example: <C>CustomerID</C>,
            body: "Click a column to make it the next key; click it again to drop it. A column named with capitals or spaces, as a pipeline or an import keeps it, is a key like any other (R678). A VARIANT, nested value or blob column is greyed out: it cannot be a key.",
          },
          {
            name: "Transform",
            default: "day for a timestamp or a date, value for anything else",
            limits:
              "value or hash bucket for any type; day, month, year for a date or timestamp; hour for a timestamp",
            body: "What the key writes a file set per: the column's value, or the period or bucket it falls in.",
          },
          {
            name: "Buckets",
            default: "16",
            limits: "A whole number from 2 to 1,024",
            body: "Shown for a hash bucket: how many file sets the column's values are spread over.",
          },
          {
            name: "Apply partitioning",
            body: (
              <>
                Sets the spec; the toast reads <em>Partitioned by …</em>. With no key picked the
                button reads <strong>Clear partitioning</strong> and resets it. A mount is refused:
                its partitioning belongs to the source.
              </>
            ),
          },
        ]}
      />
      <P>
        Partitioning decides which file a new row goes to; <strong>clustering</strong> decides the
        order of what is already there. <strong>Layout</strong> on a table&apos;s toolbar shows what
        DuckLake&apos;s own per-file statistics say — for every column, how many of the table&apos;s
        files a lookup on it opens — beside which columns this week&apos;s queries filtered on, and
        advises: cluster by the column people filter on whose files overlap, compact when files are
        small, rewrite again when files landed since the last rewrite. <strong>Rewrite now</strong>{" "}
        puts the files in key order — rows ranged on the first key at row-count quantiles, one range
        per target-sized file, each range sorted by all keys — in one transaction that rolls back
        whole on any failure, with time travel to the previous snapshot intact. A filter on the key
        then opens only the files whose range matches, and the toast says how many it opened before
        and after. The target file size is per table (default <C>LAKEHOUSE_CLUSTER_FILE_BYTES</C>,
        else 128 MiB, never capped). <strong>Keep clustered</strong> hands the table to the hourly
        maintenance pass, which rewrites it again when files were written since and leaves it out of
        file merging, since merging would fold the ranges back together. A rewrite also records its
        keys as DuckLake&apos;s own sort order (<C>SET SORTED BY</C>), so the small inserts that
        land after it are written in key order when the hourly pass flushes them; clearing the
        layout resets it. A sort set from the SQL editor shows as its own badge.
      </P>
      <FieldList
        items={[
          {
            name: "Column (each key)",
            required: true,
            limits: "1 to 4 keys, in the order clicked; any column with an order, by its own name",
            example: <C>CustomerID</C>,
            body: "Click a row of the column table to add it as the next key; the advisor's suggestion has a button that picks it for you. A column named with capitals is a key like any other (R678).",
          },
          {
            name: "Target file size (MB)",
            default: (
              <>
                <C>LAKEHOUSE_CLUSTER_FILE_BYTES</C>, else 128
              </>
            ),
            limits: "More than 0; not capped",
            body: "How big each range's file is. Fewer, larger files suit tables read in big scans; smaller ones let a lookup open less.",
          },
          {
            name: "Keep clustered",
            default: "Off",
            body: "Hands the table to the hourly maintenance pass, which rewrites it when files were written since.",
          },
          {
            name: "Rewrite now",
            body: (
              <>
                Rewrites the table in one transaction; the toast says how long it took, the files
                before and after, and how many files a lookup on the first key opens now against
                before. <strong>Forget layout</strong> drops the keys and leaves the files as they
                are. A mount is refused: its layout belongs to the source.
              </>
            ),
          },
        ]}
      />
      <P>
        A repeated SELECT is served from memory and marked <C>cached</C> in the toolbar and in
        history. The cache key includes the catalog snapshot id, so{" "}
        <strong>any write invalidates it automatically</strong> — no TTL to tune, and no way to read
        a stale answer after an insert. It is keyed per user and consulted after the access check,
        so a revoked grant cannot read a warm result. The cache lives in each replica&apos;s memory:
        behind a load balancer the same query may be a hit on one replica and a miss on another,
        which changes timing but never the answer.
      </P>
      <P>
        <strong>Explain</strong> runs <C>EXPLAIN ANALYZE</C> and shows the plan the engine chose,
        with four figures above it: the data files the table scans opened, the rows the scans passed
        on after the filters pushed into them, the rows returned, and the plan&apos;s total time.
        Files read is the number to watch. A filter on a partition or cluster key opens only the
        files that can hold a match, so a filtered query that opens every file of its table is not
        filtering on how the table is laid out (<strong>Layout</strong> shows how many files a
        lookup on each column opens). Rows from recent small inserts are still held in the catalog
        and are read without opening a file, so a new table can show 0 files read. Only SELECTs can
        be profiled, because <C>EXPLAIN ANALYZE</C> executes the statement.
      </P>
      <Callout kind="warn" title="Why there is no rows-scanned figure">
        The engine has its own rows-scanned counter, and Explain showed it until December 2026. For
        a lakehouse table, and for the files behind a data-lake mount, it reports the whole table
        once per engine thread, whatever the filter pruned. Measured: a 350,400-row table read as
        1,401,600 rows scanned at four threads, and a filter that opened one file of eight still
        counted every row of all eight, four times. The files a scan opened are counted correctly,
        so that is what is shown.
      </Callout>
      <P>
        Reading remote Parquet costs a footer round trip per file per query, so the engine caches
        that metadata — measured about 20% faster across <em>different</em> queries over the same
        files, the case the result cache doesn&apos;t cover. It stays correct because DuckLake never
        rewrites a data file: a write adds new paths and the catalog decides which are live, so what
        sits behind a cached path can&apos;t change. Files behind a lake mount can be overwritten,
        and the engine validates those.
      </P>
      <P>
        Memory and threads are editable under{" "}
        <strong>Admin → Developer runtime → Data platform</strong>, which wins over the environment
        variables below — so a running deployment can be retuned without a redeploy, and neither is
        capped by the app.
      </P>
      <P>
        Each engine gets <C>LAKEHOUSE_MEMORY_LIMIT</C> (default 2GB) and spills past it to disk
        bounded by <C>LAKEHOUSE_SPILL_LIMIT</C> (default 20GB). Both are set together deliberately:
        with a memory limit and no spill directory, DuckDB fails a query rather than spilling, so a
        large <C>GROUP BY</C> would error instead of just running slower. Set the memory limit to
        roughly half a container&apos;s RAM, and give each replica real scratch disk rather than a
        tmpfs.
      </P>

      <H2 id="spark">Running a query on Spark</H2>
      <P>
        Every query runs on DuckDB inside one app worker — fast per core, spilling to disk, but
        never spanning machines. When the deployment has a Spark engine (the endpoint or per-job
        Kubernetes provider ETL pipelines use, under Admin → Developer runtime), the Query tab
        offers a second place to run a <C>SELECT</C>: <strong>Spark cluster</strong>. The statement
        is governed exactly as on DuckDB, the catalog&apos;s inlined rows are flushed and a snapshot
        pinned, and every table it reads is resolved to that snapshot&apos;s files. A sandbox then
        builds one view per table on the cluster straight from those files — deletes applied by
        position, the catalog&apos;s internal columns dropped — runs the statement in Spark&apos;s
        SQL dialect, and the rows land in the same grid with a <C>spark</C> badge. The cluster never
        opens a catalog session. A table of your own <strong>Iceberg mount</strong> is read by Spark
        from its catalog instead, at the snapshot current when the query was planned, beside
        lakehouse tables in the same statement.
      </P>
      <Callout kind="warn" title="What stays on DuckDB">
        A data-lake mount (its views read raw files Spark cannot see), an Iceberg mount shared with
        you (Spark would need its owner&apos;s catalog credentials), a table under another
        owner&apos;s security policy (Spark cannot apply the filter, and an unfiltered read is never
        the answer), an encrypted lakehouse, and every write. The page names the reason. A query
        holds its cluster for at most <C>LAKEHOUSE_SPARK_QUERY_MINUTES</C> (default 30).
      </Callout>
      <P>
        While a Spark query runs the page checks on it every two seconds. A check that fails is
        tried again; after five failures in a row the page stops waiting and says the query may
        still be running, and the <strong>History</strong> tab shows it when it ends.
      </P>

      <NextPrev current="/docs/lakehouse/querying" />
    </>
  );
}
