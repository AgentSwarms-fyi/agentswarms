import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  Diagram,
  DocLink,
  DocsHeader,
  FieldList,
  H2,
  H3,
  NextPrev,
  P,
  Prereqs,
  Shot,
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/etl_/cdc")({
  head: () => ({
    meta: [
      { title: "Change data capture — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Keep a copy of a table in step with its source, deletes included: which databases and warehouses have a change log to read, how to set each one up, what happens to the changes on the way, and what change data capture cannot do.",
      },
      { property: "og:title", content: "Change data capture — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Inserts, updates and deletes from one database to another, and the limits.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/etl/cdc" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/etl/cdc" }],
  }),
  component: EtlCdcPage,
});

function EtlCdcPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Change data capture"
        description="Keep a copy of a table in step with its source, deletes included: which sources have a change log to read, how to set each one up, what happens to the changes on the way, and what it cannot do."
      />
      <P>
        Part of the <DocLink to="/docs/etl">ETL Pipelines</DocLink> guide. A batch read asks a table
        what it holds now. Change data capture (CDC) asks what happened to it: every insert, update
        and delete since the last run. Use it to mirror a table into another database, a warehouse
        or the lakehouse, to keep a history of every version of a row, or to move a database with
        little downtime. The source and the target need not be the same kind of database.
      </P>

      <H2 id="choose">Batch, incremental or change data capture</H2>
      <Table
        headers={["Read", "Moves each run", "Sees deletes", "Asks of the source"]}
        rows={[
          [
            "Table or SQL query",
            "The whole result",
            "Yes, when the target is replaced",
            "Nothing but the right to read",
          ],
          [
            "Table, with an incremental cursor column",
            "Rows whose column moved past the last run",
            "No",
            "A column that moves forward",
          ],
          [
            "Change data capture, from the change log",
            "Each change, in order",
            "Yes",
            "Its change log turned on",
          ],
          [
            "Change data capture, by a column",
            "Rows whose column moved past the last run",
            "Those a column marks as deleted",
            "A column that moves forward",
          ],
        ]}
      />
      <P>
        If the table is small, or is only ever added to, a batch or incremental read is simpler and
        asks nothing of the source.
      </P>

      <H2 id="how">How it works</H2>
      <Diagram caption="The place in the log is kept only once the rows are loaded, so a run that fails reads the same changes again.">{`first run   note the place in the log ──> read the whole table ──> load ──> keep the place

each run    read the log from that place ──> steps ──> load ──> keep the new place
            U  id=2  amount=21.75
            D  id=1
            I  id=4  amount=10.50`}</Diagram>
      <P>Every change arrives as a row: the table&apos;s own columns, and four more.</P>
      <FieldList
        items={[
          {
            name: "_cdc_action",
            body: "I for an insert, U for an update, D for a delete. The first run's rows are all I.",
          },
          {
            name: "_cdc_deleted",
            body: "True on a delete. A merge reads this column to tell which rows to remove.",
          },
          {
            name: "_cdc_lsn",
            body: "Where in the log the change was: a log sequence number, a binlog file and offset, a table version or a time, as the source counts.",
          },
          {
            name: "_cdc_seq",
            body: "The order to apply the changes in. When a row changed twice in one run, the higher number is the later state.",
          },
        ]}
      />
      <P>
        A delete carries the row&apos;s key, and its other columns only where the source logs them.
      </P>

      <H2 id="set-up">Set up a change data capture pipeline</H2>
      <Prereqs
        items={[
          "A connection to the source, whose user has the rights listed for it below.",
          "A primary key on the source table, which the target merges on.",
          "The source's change log turned on, or a column that moves forward on every change.",
        ]}
      />
      <Steps
        items={[
          {
            title: "Add a Database or Lakehouse source",
            body: (
              <>
                Choose the connection and the table, and set <strong>Read</strong> to{" "}
                <strong>Change data capture</strong>.
              </>
            ),
          },
          {
            title: "Choose where the changes come from",
            body: (
              <>
                <strong>Read changes from</strong>: the source&apos;s change log where it has one
                that a pipeline can read, or a column that moves forward.
              </>
            ),
          },
          {
            title: "Check setup",
            body: (
              <>
                It asks the database what is turned on and lists what is missing, each with the
                statement that turns it on. It only reads: run the statements yourself, as a user
                who may.
              </>
            ),
          },
          {
            title: "Add a target, and merge on the key",
            body: (
              <>
                <strong>Write mode: Merge</strong> with the table&apos;s primary key keeps a mirror.{" "}
                <DocLink to="/docs/etl/cdc#targets">Into a target</DocLink> has the other choices.
              </>
            ),
          },
          {
            title: "Run it once, then schedule it",
            body: (
              <>
                The first run copies the whole table. Then run it more often than the source lets go
                of its log: on an interval, or <strong>Continuous</strong>, which looks again every
                few seconds.
              </>
            ),
          },
        ]}
      />
      <Shot
        src="/docs-shots/etl/cdc-check-setup.png"
        alt="Check setup on a MySQL source: Something is missing. log_bin, binlog_format and binlog_row_image are met; binlog_row_metadata is MINIMAL, with the statement that sets it to FULL; the binlog is not compressed; the user has both rights; binlogs are kept 30 days; the table is found; one foreign key cascades into the table, and rows a cascade deletes are not written to the binlog"
        width={285}
        height={572}
      />
      <P>
        A preview shows up to 500 rows of the table as it is, and records nothing: it makes no
        replication slot and moves no position.
      </P>

      <H2 id="sources">Where changes come from</H2>
      <Table
        headers={["Source", "Its change log", "Needs on the source"]}
        rows={[
          [
            "PostgreSQL, TimescaleDB, AlloyDB",
            "A logical replication slot (wal2json) the engine makes and manages, one for each pipeline source",
            "wal_level = logical; the wal2json plugin installed and, on servers that have the setting, listed in output_plugin_libraries; a user with the REPLICATION role (rds_replication on RDS); a free replication slot (one per pipeline source)",
          ],
          [
            "MySQL, MariaDB",
            "The binary log, as a replica reads it; nothing is left on the server",
            "log_bin = ON, binlog_format = ROW, binlog_row_image = FULL and binlog_row_metadata = FULL (MySQL 8.0 or MariaDB 10.5, or later), with compression and partial JSON off, as they are unless turned on; a user with REPLICATION SLAVE and REPLICATION CLIENT; binlogs kept for longer than the time between runs",
          ],
          [
            "SQL Server, Azure SQL",
            "The change table SQL Server's own capture job fills",
            "change data capture turned on for the database and the table (sys.sp_cdc_enable_db, sys.sp_cdc_enable_table); SQL Server Agent running (Azure SQL Database runs its own); a user who may read the cdc schema; changes kept for longer than the time between runs (three days unless changed)",
          ],
          [
            "Oracle (a direct connection)",
            "The redo log, through LogMiner; large objects (CLOB, BLOB) are left out of changes",
            "ARCHIVELOG mode; supplemental logging on the database and, for all columns, on the table; a user with LOGMINING and SELECT_CATALOG_ROLE; archived logs kept for longer than the time between runs; for a pluggable database, Oracle 21c or later",
          ],
          [
            "Snowflake",
            "The table's net changes between two runs (CHANGES); an update comes as the old row deleted and the new one inserted",
            "CHANGE_TRACKING = TRUE on the table; Time Travel that reaches back to the last run (DATA_RETENTION_TIME_IN_DAYS)",
          ],
          [
            "BigQuery",
            "The table's change history (CHANGES), up to eleven minutes ago",
            "enable_change_history = TRUE on the table; a time travel window that reaches back to the last run (seven days unless changed)",
          ],
          [
            "Databricks",
            "The table's change data feed (table_changes); an update comes as the row before, deleted, and the row after",
            "delta.enableChangeDataFeed = true on the table; its history kept for longer than the time between runs",
          ],
          [
            "Lakehouse",
            "The table's changes between lakehouse snapshots; an update comes as the row before, deleted, and the row after",
            "a table of this lakehouse, with no row or column policy on it; snapshots kept for longer than the time between runs",
          ],
          [
            "CockroachDB, Greenplum, YugabyteDB, SingleStore, StarRocks, Doris, PlanetScale, Azure Synapse, Redshift, ClickHouse, Trino, Athena",
            "None a pipeline can read: choose a column that moves forward",
            "a column that moves forward on every insert and update, such as updated_at. A row removed outright is not seen: mark rows deleted in a column instead",
          ],
        ]}
      />

      <H2 id="prepare">Prepare each source</H2>
      <P>
        Run these as an administrator of the source, with your own names in place of{" "}
        <C>shop.orders</C> and <C>pipeline_user</C>. <strong>Check setup</strong> then says what is
        still missing.
      </P>
      <H3 id="postgresql">PostgreSQL, TimescaleDB, AlloyDB</H3>
      <Code lang="sql">{`-- Then restart the server. On RDS: rds.logical_replication = 1 in the parameter group;
-- on Cloud SQL: cloudsql.logical_decoding; on AlloyDB: alloydb.logical_decoding.
ALTER SYSTEM SET wal_level = 'logical';
ALTER ROLE pipeline_user REPLICATION;        -- on RDS: GRANT rds_replication TO pipeline_user
GRANT SELECT ON shop.orders TO pipeline_user;

-- Only for a table with no primary key, so its updates and deletes are logged:
ALTER TABLE shop.orders REPLICA IDENTITY FULL;

-- Recommended: how much log a pipeline that stopped running may hold back.
ALTER SYSTEM SET max_slot_wal_keep_size = '50GB';`}</Code>
      <P>
        The wal2json plugin comes with RDS, Cloud SQL and AlloyDB; on your own server install its
        package (<C>postgresql-16-wal2json</C> on Debian and Ubuntu, for version 16). Partitions are
        read with their table, those made after the pipeline too.
      </P>
      <H3 id="mysql">MySQL, MariaDB</H3>
      <Code lang="sql">{`-- MySQL 8 has log_bin, binlog_format = ROW and binlog_row_image = FULL unless changed, and keeps
-- binlogs for 30 days. On RDS, turn on automated backups and set the parameter group.
SET PERSIST binlog_row_metadata = 'FULL';

-- MariaDB: in the server's configuration file, then restart it.
--   log_bin = mariadb-bin
--   binlog_format = ROW
--   binlog_row_metadata = FULL

GRANT REPLICATION SLAVE, REPLICATION CLIENT ON *.* TO 'pipeline_user'@'%';
GRANT SELECT ON shop.orders TO 'pipeline_user'@'%';`}</Code>
      <H3 id="sql-server">SQL Server, Azure SQL</H3>
      <Code lang="sql">{`EXEC sys.sp_cdc_enable_db;                  -- on RDS: EXEC msdb.dbo.rds_cdc_enable_db 'your_database'
EXEC sys.sp_cdc_enable_table @source_schema = N'shop', @source_name = N'orders', @role_name = NULL;
GRANT SELECT ON SCHEMA::cdc TO pipeline_user;
GRANT SELECT ON shop.orders TO pipeline_user;

-- Keep changes for seven days instead of three (the value is in minutes):
EXEC sys.sp_cdc_change_job @job_type = N'cleanup', @retention = 10080;`}</Code>
      <H3 id="oracle">Oracle</H3>
      <Code lang="sql">{`-- As SYSDBA. The first line restarts the database.
SHUTDOWN IMMEDIATE; STARTUP MOUNT; ALTER DATABASE ARCHIVELOG; ALTER DATABASE OPEN;
ALTER DATABASE ADD SUPPLEMENTAL LOG DATA;

-- In the database that holds the table:
ALTER TABLE shop.orders ADD SUPPLEMENTAL LOG DATA (ALL) COLUMNS;
GRANT LOGMINING, SELECT_CATALOG_ROLE TO pipeline_user;
GRANT EXECUTE ON DBMS_LOGMNR TO pipeline_user;
GRANT SELECT ON shop.orders TO pipeline_user;`}</Code>
      <P>
        The connection needs a host, a port and a service name: pipelines connect to Oracle
        directly, not through ORDS.
      </P>
      <H3 id="warehouses">Snowflake, BigQuery, Databricks</H3>
      <Code lang="sql">{`-- Snowflake
ALTER TABLE shop.orders SET CHANGE_TRACKING = TRUE;
ALTER TABLE shop.orders SET DATA_RETENTION_TIME_IN_DAYS = 7;   -- more than 1 needs Enterprise Edition

-- BigQuery
ALTER TABLE shop.orders SET OPTIONS (enable_change_history = TRUE);

-- Databricks
ALTER TABLE shop.orders SET TBLPROPERTIES (delta.enableChangeDataFeed = true);`}</Code>
      <P>
        Each records changes from that moment on, so turn it on before the pipeline&apos;s first
        run.
      </P>
      <H3 id="by-column">A column that moves forward</H3>
      <P>
        Each run reads the rows whose column is past the last run&apos;s highest value, oldest
        first, as updates. Choose a column the source sets on every insert and every update, such as{" "}
        <C>updated_at</C>, and index it. <strong>Column that marks a row deleted</strong> turns a
        marked row into a delete: true, 1, yes, deleted or any time counts as deleted; empty, 0 and
        false do not.
      </P>

      <H2 id="transform">Transform changes on the way</H2>
      <P>
        Changes can be cleaned, renamed, masked and filtered before they land. Filter, Select,
        Rename, Derive, Fill nulls, Drop nulls, Sort, Limit, Quality gate, SQL and Python pass them
        on, their <C>_cdc_</C> columns with them.
      </P>
      <UL>
        <li>
          A delete may carry its key alone, so a <strong>Filter</strong> always lets it through.
          Deleting a row the filter had kept out deletes nothing.
        </li>
        <li>
          A <strong>Quality gate</strong> judges only the live rows. A unique rule is refused, since
          a row changed twice in a run is two changes with one key.
        </li>
        <li>
          A <strong>SQL</strong> or <strong>Python</strong> step must keep the <C>_cdc_</C> columns.
          If it drops them, the load stops rather than guess.
        </li>
        <li>
          On the <strong>Spark</strong> engine, changes go straight to their target, with no steps
          between.
        </li>
      </UL>
      <H3 id="aggregate">Why Aggregate, Join, Union and De-duplicate need a second pipeline</H3>
      <P>
        These steps work on a whole table, and a run of changes is not one. It holds only the rows
        that changed, some of them twice, some of them deletes. Say three orders of 100 make a total
        of 300, and one is changed to 120:
      </P>
      <Table
        headers={["", "What it sees", "Total"]}
        rows={[
          ["Aggregate on the changes", "One row: U, amount 120", "120, which is wrong"],
          ["Aggregate on the loaded table", "Three rows: 100, 100, 120", "320"],
        ]}
      />
      <P>
        So the editor refuses them on changes and says why. Split the work in two: the first
        pipeline merges the changes into a table, and the second reads that table, aggregates or
        joins, and writes the result. Set the second one&apos;s <strong>Run after</strong> to the
        first, and it starts each time the first succeeds. A SQL or Python step is not refused, but
        a SUM or COUNT in one sees the changes alone too.
      </P>

      <H2 id="targets">Into a target</H2>
      <Table
        headers={["What you want", "Write mode", "What a delete does"]}
        rows={[
          [
            "A mirror of the source table",
            "Merge, with the primary key, Update and insert",
            "Deletes the row",
          ],
          [
            "A mirror that keeps removed rows",
            "Merge, Mark deleted rows",
            "Sets the flag or the time you choose",
          ],
          [
            "A history of every version",
            "Merge, Keep history (type 2)",
            "Closes the current version",
          ],
          ["A log of every change", "Append", "Adds a row with _cdc_action D"],
        ]}
      />
      <P>
        <strong>Replace</strong> is refused: a run brings only what changed, and would leave the
        table with that and nothing else. When a row changed more than once in a run, the latest
        change wins. A Lakehouse target keeps no <C>_cdc_</C> column when it merges. Changes merge
        into every database and warehouse target and into Delta tables on object storage. Where a
        target has no MERGE statement, the same result is written as UPDATE, DELETE and INSERT. Keep
        history needs a target that speaks one of these: StarRocks and Doris do not.
      </P>
      <Shot
        src="/docs-shots/etl/merge-history.png"
        alt="A Lakehouse target fed by change events, Keep history (type 2): the note that the latest event per key wins and a delete closes the current version; primary key order_id; Valid from column valid_from, Valid to column valid_to; Close rows a run does not bring, off and unavailable for change events"
        width={310}
        height={424}
      />

      <H2 id="migrate">Move a database with little downtime</H2>
      <P>
        Change data capture copies a table while its application keeps writing, then keeps the copy
        in step until you switch. The two sides may be different databases, such as Oracle to
        PostgreSQL or SQL Server to Snowflake, with or without steps between.
      </P>
      <Steps
        items={[
          {
            title: "Create the target schema yourself if you need more than columns",
            body: "A target table the pipeline makes has the columns and their types. Indexes, foreign keys, defaults, sequences, views, triggers and stored procedures do not come across.",
          },
          {
            title: "Add a source and a target for each table",
            body: "One pipeline may hold several pairs, each with its own place in the log. Merge each on its primary key.",
          },
          {
            title: "Run it, then make it Continuous",
            body: "The first run copies the tables as they are. Each run after brings what changed meanwhile.",
          },
          {
            title: "Compare",
            body: "Count rows on both sides, and the sum of a number column, while the source is quiet.",
          },
          {
            title: "Switch",
            body: "Stop writes to the source, wait for a run whose log says 0 changes, set the target's sequences past the highest key, and point the application at the target.",
          },
          {
            title: "Delete the pipeline",
            body: "On PostgreSQL this also drops its replication slots, which would otherwise hold the old server's log.",
          },
        ]}
      />

      <H2 id="limits">Limitations</H2>
      <H3 id="limits-all">For every source</H3>
      <FieldList
        items={[
          {
            name: "Runs, not a live stream",
            body: "Changes move when a run looks for them. Continuous looks again every few seconds (Poll every, 1 second at least); an interval or cron schedule, when it fires. An application that must react within milliseconds needs an event stream.",
          },
          {
            name: "One table for each source step",
            body: "A whole schema is not captured in one go. Two tables changed in one transaction arrive by two source steps, so the target can show one before the other for a moment.",
          },
          {
            name: "At least once",
            body: "A run that fails after loading reads the same changes again. A merge ends at the same rows; an Append target can hold a change twice. Continuous runs whose targets are all lakehouse tables are exactly-once.",
          },
          {
            name: "A run holds its changes in memory",
            body: "So does the first run, with the whole table. For a table too large for that, turn Initial snapshot off and run once, which only notes the place in the log; copy the table with a batch pipeline into the same target; then schedule the change data capture pipeline, whose changes land over the copy.",
          },
          {
            name: "Changes to the table's columns",
            body: "A new column reaches the target with the next row that changes, when the target's Schema drift is Evolve or Warn; rows loaded before read empty in it. A dropped or renamed column is not dropped or renamed in the target. Indexes, defaults and constraints never come across.",
          },
          {
            name: "A key to merge on",
            body: "The target finds a row by its key. Without one, only Append, the log of every change, gives a right answer.",
          },
          {
            name: "TRUNCATE",
            body: "PostgreSQL, MySQL, MariaDB and Oracle log it as one statement, not as a delete of each row. The run's log warns, and the target keeps its rows: empty the target too. SQL Server refuses to truncate a captured table. Snowflake and BigQuery record it as deletes.",
          },
          {
            name: "One way",
            body: "Changes go from source to target only. A row edited in the target is written over the next time it changes in the source.",
          },
          {
            name: "The log does not wait for ever",
            body: "If what the next run needs is gone, the run stops and says so rather than skip changes. Run more often than the source lets go, or keep its log longer.",
          },
          {
            name: "Names",
            body: "A schema and table name of letters, digits, _, $ and -.",
          },
        ]}
      />
      <H3 id="limits-source">For each source</H3>
      <Table
        headers={["Source", "Limitations"]}
        rows={[
          [
            "PostgreSQL, TimescaleDB, AlloyDB",
            <UL tight key="pg">
              <li>
                The slot holds the source&apos;s log until a run reads it. A pipeline that is paused
                or keeps failing can fill the source&apos;s disk: set <C>max_slot_wal_keep_size</C>,
                and delete a pipeline you no longer need.
              </li>
              <li>
                A table with no primary key is refused until <C>REPLICA IDENTITY FULL</C> is set on
                it, because its updates and deletes are not in the log.
              </li>
              <li>
                Rows that leave with a dropped partition or chunk are not seen as deletes. A view
                has no log.
              </li>
              <li>
                A slot stays on its server. After a failover to a replica without it, the run stops
                and says so.
              </li>
              <li>The numbers NaN and Infinity arrive empty.</li>
            </UL>,
          ],
          [
            "MySQL, MariaDB",
            <UL tight key="my">
              <li>
                Rows that a foreign key&apos;s <C>ON DELETE CASCADE</C>, <C>ON UPDATE CASCADE</C> or{" "}
                <C>SET NULL</C> changes are not written to the binlog, so the target keeps them as
                they were. Check setup warns when the table has one.
              </li>
              <li>
                A compressed binlog (<C>binlog_transaction_compression</C>, or{" "}
                <C>log_bin_compress</C> on MariaDB) and partial JSON updates cannot be read. The run
                refuses them.
              </li>
              <li>
                The place in the log is a file and an offset on one server. After a failover to a
                replica, whose files differ, start the source again.
              </li>
              <li>
                Changes written before <C>binlog_row_metadata</C> was FULL carry no column names.
              </li>
            </UL>,
          ],
          [
            "SQL Server, Azure SQL",
            <UL tight key="ms">
              <li>
                The capture job runs behind the table, every five seconds unless changed. SQL Server
                Express has no Agent, so it has no capture.
              </li>
              <li>
                A capture keeps the columns it was made with. After adding a column, make a second
                capture (<C>sys.sp_cdc_enable_table</C> with another <C>@capture_instance</C>); the
                pipeline moves to it by itself. A table can have two at a time.
              </li>
            </UL>,
          ],
          [
            "Oracle",
            <UL tight key="ora">
              <li>
                CLOB, BLOB, LONG, XMLTYPE and JSON columns come with the first run and are left out
                of changes after it.
              </li>
              <li>
                Let a run finish before altering the table: LogMiner names the columns of older
                changes by the table as it is now, and the run stops when it cannot.
              </li>
              <li>
                A transaction that stays open for hours makes every run read the log from its start.
              </li>
            </UL>,
          ],
          [
            "Snowflake",
            <UL tight key="sf">
              <li>
                Net changes only: a row that changed three times between two runs comes once, as it
                ended, and one inserted and deleted between them does not come at all.
              </li>
              <li>
                An append log has an update as two rows, D then U. Changes reach back as far as Time
                Travel, one day unless changed.
              </li>
            </UL>,
          ],
          [
            "BigQuery",
            <UL tight key="bq">
              <li>
                A run reads up to eleven minutes ago, so that what it reads is settled, and asks for
                a day at a time.
              </li>
              <li>
                Rows removed by partition expiration are not recorded. A table changed inside a
                multi-statement transaction, one fed by BigQuery&apos;s own change data capture, a
                view and an external table cannot be read.
              </li>
              <li>The change history is stored and billed by BigQuery.</li>
            </UL>,
          ],
          [
            "Databricks",
            <UL tight key="dbx">
              <li>
                A column renamed, dropped or given another type between two runs makes those changes
                unreadable: let a run finish first.
              </li>
              <li>
                Turning the feed off and on again leaves a gap, and VACUUM can remove changes a late
                run still needs.
              </li>
            </UL>,
          ],
          [
            "Lakehouse",
            <UL tight key="lake">
              <li>A table with a row or column policy is refused, so a feed cannot go round it.</li>
              <li>
                When <C>CREATE OR REPLACE</C>, or a drop and a create, puts a new table under the
                same name, the next run deletes the old table&apos;s rows and inserts the new
                one&apos;s.
              </li>
            </UL>,
          ],
          [
            "By a column",
            <UL tight key="col">
              <li>A row removed outright is never seen. Mark it deleted in a column instead.</li>
              <li>
                A row committed late, with a value at or below the last run&apos;s highest, is
                missed. Values the database sets at commit, or a version number, are safer than the
                application&apos;s clock.
              </li>
              <li>
                A changed key leaves the old row in the target, and rows whose column is empty come
                with the first run only.
              </li>
            </UL>,
          ],
        ]}
      />
      <Callout kind="info" title="What has been run against a real server">
        <p>
          PostgreSQL 16, MySQL 8.4, MariaDB 11.4, SQL Server 2022, Oracle 23.26 and the lakehouse:
          inserts, updates, deletes, changed keys, rolled-back transactions and failed runs.
          Snowflake, BigQuery and Databricks are written to their vendors&apos; documented
          interfaces and have not yet been run against a live account: try them on a copy first.
        </p>
      </Callout>

      <H2 id="troubleshooting">When a run stops or warns</H2>
      <P>
        The run&apos;s log has a line starting <C>[etl] cdc:</C> for each source: how many changes
        it read and up to where.
      </P>
      <Table
        headers={["The log says", "What to do"]}
        rows={[
          [
            "The changes in between cannot be read",
            "The source let go of its log before this run, or the slot or capture was removed. Start again from the whole table, as below, then run more often or keep the log longer.",
          ],
          [
            "the source needs binlog_row_metadata = FULL",
            "A setting changed since the pipeline was made. Check setup has the statement.",
          ],
          [
            "has no primary key, so the log leaves its updates and deletes out",
            "Give the PostgreSQL table a primary key, or run the ALTER TABLE the message names.",
          ],
          [
            "the capture has not started",
            "SQL Server Agent is not running, or the capture is seconds old. Start the Agent and run again.",
          ],
          [
            "was truncated",
            "The source table was emptied. Empty the target too, or start again from the whole table.",
          ],
          [
            "is of a step this pipeline no longer has",
            "A replication slot outlived its source step and holds the source's log. Run the statement the message names.",
          ],
          [
            "0 change(s) when you expected some",
            "The change is not committed, is in another table, or the source writes its log behind (SQL Server by seconds, BigQuery by eleven minutes).",
          ],
        ]}
      />
      <H3 id="start-again">Start again from the whole table</H3>
      <P>
        Delete the source step and add a new one: its first run takes a fresh snapshot. Merging the
        snapshot brings every row up to date but cannot know which rows were deleted in the gap, so
        empty the target first, or delete the rows the source no longer has.
      </P>

      <NextPrev current="/docs/etl/cdc" />
    </>
  );
}
