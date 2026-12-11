// A file chosen for an upload into a new lakehouse table, checked against
// what the server takes (R690). The fields that show it are LakeUploadFields.
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";

import {
  LAKE_UPLOAD_FORMATS_TEXT,
  lakeUploadFormat,
  tooLargeText,
  type LakeUploadProgress,
} from "@/lib/lakehouseUpload";
import { xlsxSheetNames, type XlsxSheet } from "@/lib/xlsxSheetNames";
import { lakehouseUploadInfo } from "@/utils/lakehouseUpload.functions";

export type LakeUploadInfo = {
  enabled: boolean;
  maxMb: number;
  schemas: string[];
  excel: boolean;
  datasetMaxMb: number;
  datasetMaxRows: number;
};

/** A chosen file, checked against what the server takes. */
export function useLakeUploadFile(token: string, active: boolean) {
  const infoFn = useServerFn(lakehouseUploadInfo);
  const [info, setInfo] = useState<LakeUploadInfo | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [sheets, setSheets] = useState<XlsxSheet[] | null>(null);
  const [sheet, setSheet] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [progress, setProgress] = useState<LakeUploadProgress | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!active || info || !token) return;
    let cancelled = false;
    infoFn({ data: { access_token: token } })
      .then((r) => {
        if (cancelled) return;
        if (!r.ok) return setInfoError(r.error);
        setInfo({
          enabled: r.enabled,
          maxMb: r.maxMb,
          schemas: r.schemas,
          excel: r.excel,
          datasetMaxMb: r.datasetMaxMb,
          datasetMaxRows: r.datasetMaxRows,
        });
      })
      .catch((e) => !cancelled && setInfoError((e as Error).message));
    return () => {
      cancelled = true;
    };
  }, [active, info, token, infoFn]);

  useEffect(() => {
    setSheets(null);
    setSheet("");
    if (!file) return setProblem(null);
    const format = lakeUploadFormat(file.name);
    if (!format) {
      return setProblem(
        `${file.name} is not a file the lakehouse reads: choose ${LAKE_UPLOAD_FORMATS_TEXT}.`,
      );
    }
    if (info && file.size > info.maxMb * 1024 * 1024) {
      return setProblem(tooLargeText(file.name, file.size, info.maxMb));
    }
    if (format !== "excel") return setProblem(null);
    if (info && !info.excel) {
      return setProblem(
        "This server can't read Excel files: save the sheet as CSV in Excel and upload that.",
      );
    }
    let cancelled = false;
    setProblem("Reading the workbook's sheets…");
    xlsxSheetNames(file)
      .then((list) => {
        if (cancelled) return;
        setSheets(list);
        setSheet((list.find((s) => !s.hidden) ?? list[0]).name);
        setProblem(null);
      })
      .catch((e) => !cancelled && setProblem((e as Error).message));
    return () => {
      cancelled = true;
    };
  }, [file, info]);

  return {
    info,
    infoError,
    file,
    setFile,
    sheets,
    sheet,
    setSheet,
    /** Why the file cannot be uploaded yet; "Reading…" while it is looked at. */
    problem: infoError ?? problem,
    progress,
    setProgress,
    abortRef,
  };
}

export type LakeUploadFileState = ReturnType<typeof useLakeUploadFile>;
