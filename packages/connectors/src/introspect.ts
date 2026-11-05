import type { SqlRunner } from './adapters.js';

export type IntrospectedColumn = {
  name: string;
  dataType: string;
  isNullable: boolean;
  isPiiCandidate: boolean;
};

export type IntrospectedForeignKey = {
  constraintName: string;
  column: string;
  targetTable: string;
  targetColumn: string;
  deleteRule: 'CASCADE' | 'RESTRICT' | 'SET NULL' | 'NO ACTION';
};

export type IntrospectedTable = {
  tableName: string;
  columns: IntrospectedColumn[];
  primaryKeyColumns: string[];
  foreignKeys: IntrospectedForeignKey[];
};

const PII_KEYWORDS = ['email', 'phone', 'name', 'address', 'ssn', 'tax', 'dob', 'ip', 'birth', 'password', 'token'];

export class PostgresSchemaIntrospector {
  static isPiiColumnName(columnName: string): boolean {
    const lower = columnName.toLowerCase();
    return PII_KEYWORDS.some(kw => lower.includes(kw));
  }

  async introspectTables(db: SqlRunner, schemaName = 'public'): Promise<IntrospectedTable[]> {
    const tableQuery = `
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = $1 AND table_type = 'BASE TABLE'
      ORDER BY table_name;
    `;
    const tablesResult = await db.query<{ table_name: string }>(tableQuery, [schemaName]);
    const tables: IntrospectedTable[] = [];

    for (const row of tablesResult.rows) {
      const tableName = row.table_name;

      // 1. Columns
      const colQuery = `
        SELECT column_name, data_type, is_nullable
        FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = $2
        ORDER BY ordinal_position;
      `;
      const colResult = await db.query<{ column_name: string; data_type: string; is_nullable: string }>(colQuery, [
        schemaName,
        tableName,
      ]);

      const columns: IntrospectedColumn[] = colResult.rows.map(c => ({
        name: c.column_name,
        dataType: c.data_type,
        isNullable: c.is_nullable === 'YES',
        isPiiCandidate: PostgresSchemaIntrospector.isPiiColumnName(c.column_name),
      }));

      // 2. Primary Keys
      const pkQuery = `
        SELECT kcu.column_name
        FROM information_schema.table_constraints tc
        JOIN information_schema.key_column_usage kcu
          ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
        WHERE tc.constraint_type = 'PRIMARY KEY'
          AND tc.table_schema = $1
          AND tc.table_name = $2;
      `;
      const pkResult = await db.query<{ column_name: string }>(pkQuery, [schemaName, tableName]);
      const primaryKeyColumns = pkResult.rows.map(r => r.column_name);

      // 3. Foreign Keys
      const fkQuery = `
        SELECT
          tc.constraint_name,
          kcu.column_name,
          ccu.table_name AS foreign_table_name,
          ccu.column_name AS foreign_column_name,
          rc.delete_rule
        FROM information_schema.table_constraints tc
        JOIN information_schema.key_column_usage kcu
          ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
        JOIN information_schema.constraint_column_usage ccu
          ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
        JOIN information_schema.referential_constraints rc
          ON rc.constraint_name = tc.constraint_name
        WHERE tc.constraint_type = 'FOREIGN KEY'
          AND tc.table_schema = $1
          AND tc.table_name = $2;
      `;
      const fkResult = await db.query<{
        constraint_name: string;
        column_name: string;
        foreign_table_name: string;
        foreign_column_name: string;
        delete_rule: string;
      }>(fkQuery, [schemaName, tableName]);

      const foreignKeys: IntrospectedForeignKey[] = fkResult.rows.map(f => ({
        constraintName: f.constraint_name,
        column: f.column_name,
        targetTable: f.foreign_table_name,
        targetColumn: f.foreign_column_name,
        deleteRule: (f.delete_rule as IntrospectedForeignKey['deleteRule']) || 'NO ACTION',
      }));

      tables.push({
        tableName,
        columns,
        primaryKeyColumns,
        foreignKeys,
      });
    }

    return tables;
  }
}
