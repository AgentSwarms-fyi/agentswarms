// What an upload into the lakehouse may be, before a byte is sent (R690):
// the size limit, the schemas the caller can land a new table in, and
// whether the engine reads Excel. Sheets, the Lakehouse page and the Data
// Catalog ask this so the file picker can refuse a file at once instead of
// after the upload.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { resolveCaller, type Fail } from "@/utils/sheets/shared.server";

export const lakehouseUploadInfo = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(
    async ({
      data,
    }): Promise<
      | {
          ok: true;
          enabled: boolean;
          maxMb: number;
          /** Schemas a new table can land in: the caller's own, not mounts. */
          schemas: string[];
          excel: boolean;
          /** The other way in, a dataset (Postgres, queried in the browser). */
          datasetMaxMb: number;
          datasetMaxRows: number;
        }
      | Fail
    > => {
      const caller = await resolveCaller(data.access_token);
      if (!caller.ok) return caller;
      const { getPlatformResources } = await import("@/utils/notebookRuntime/config.server");
      const maxMb = (await getPlatformResources()).sheetsUploadMaxMb;
      const { uploadMaxBytes, uploadMaxRows } = await import("@/utils/data/ingest.server");
      const dataset = {
        datasetMaxMb: Math.floor(uploadMaxBytes() / (1024 * 1024)),
        datasetMaxRows: uploadMaxRows(),
      };
      const core = await import("@/utils/lakehouse/core.server");
      if (!core.lakehouseEnabled()) {
        return { ok: true, enabled: false, maxMb, schemas: [], excel: false, ...dataset };
      }
      try {
        // Booting the engine here also says whether Excel loaded.
        (await core.lakehouseConnection()).closeSync();
        const schemas = (await core.accessibleSchemas(caller.userId))
          .filter((s) => s.user_id === caller.userId && !s.lake_source_id && !s.iceberg_catalog_id)
          .map((s) => s.name)
          .sort((a, b) => a.localeCompare(b));
        return {
          ok: true,
          enabled: true,
          maxMb,
          schemas,
          excel: core.excelExtensionAvailable(),
          ...dataset,
        };
      } catch (e) {
        return { ok: false, error: `Could not read the lakehouse: ${(e as Error).message}` };
      }
    },
  );
