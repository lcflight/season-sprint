import { PrismaD1 } from "@prisma/adapter-d1";

/** Every DateTime column in schema.prisma. tests/d1Adapter.test.ts keeps this in step. */
export const DATE_COLUMNS: ReadonlySet<string> = new Set([
  "createdAt", "deletedAt", "deleteAfter",
  "updatedAt",
  "revokedAt",
  "reviewedAt",
  "date",
]);

type Adapter = Awaited<ReturnType<PrismaD1["connect"]>>;
type Queryable = Pick<Adapter, "queryRaw">;

// ColumnTypeEnum in @prisma/driver-adapter-utils, which isn't a dependency here.
const TEXT = 7;
const DATE_TIME = 10;

/** Make queries report text columns as text, whatever the text looks like. */
function fixColumnTypes<T extends Queryable>(queryable: T): T {
  const queryRaw = queryable.queryRaw.bind(queryable);
  queryable.queryRaw = async (query) => {
    const result = await queryRaw(query);
    result.columnTypes = result.columnTypes.map((type, i) =>
      type === DATE_TIME && !DATE_COLUMNS.has(result.columnNames[i]) ? TEXT : type
    );
    return result;
  };
  return queryable;
}

/**
 * The D1 adapter, with its column types corrected. D1 doesn't report them, so
 * the adapter guesses each one from the first value in the column. Text that
 * looks like a date there makes it a date column, and reading the other rows
 * then fails.
 */
export function createD1Adapter(d1: D1Database): PrismaD1 {
  const factory = new PrismaD1(d1);
  const connect = factory.connect;
  factory.connect = async () => {
    const adapter = fixColumnTypes(await connect());
    const startTransaction = adapter.startTransaction.bind(adapter);
    adapter.startTransaction = async (isolationLevel) =>
      fixColumnTypes(await startTransaction(isolationLevel));
    return adapter;
  };
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- mistakes the database inside it for one made here
  return factory;
}
