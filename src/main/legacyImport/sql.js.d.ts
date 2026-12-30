declare module 'sql.js' {
  export interface SqlJsStatement {
    bind(values?: unknown[]): boolean
    step(): boolean
    getAsObject(): Record<string, unknown>
    reset(): void
    free(): boolean
  }

  export interface SqlJsDatabase {
    run(sql: string, params?: unknown[]): unknown
    exec(sql: string, params?: unknown[]): Array<{ columns: string[]; values: unknown[][] }>
    prepare(sql: string, params?: unknown[]): SqlJsStatement
    export(): Uint8Array
    close(): void
  }

  export interface SqlJsStatic {
    Database: new (data?: ArrayLike<number> | Uint8Array) => SqlJsDatabase
  }

  export interface SqlJsConfig {
    locateFile?: (file: string) => string
  }

  export default function initSqlJs(config?: SqlJsConfig): Promise<SqlJsStatic>
}
