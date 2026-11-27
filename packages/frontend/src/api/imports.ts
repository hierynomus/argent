import type { ImportCsvBody, ImportResult, ImportZipResult } from "@argent/shared"
import { http } from "./client"

export const importCamt053 = (file: File) => http.upload<ImportResult>("/import", file)

export const importCamt053Zip = (file: File) => http.upload<ImportZipResult>("/import/zip", file)

/** MT940 statements: like a ZIP, one file can hold several accounts, so the answer is a list too. */
export const importMt940 = (file: File) => http.upload<ImportZipResult>("/import/mt940", file)

export const importCsv = (body: ImportCsvBody) => http.post<ImportResult>("/import/csv", body)
