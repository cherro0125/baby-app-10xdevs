const mockOpenDatabaseAsync = jest.fn();

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: (...args: unknown[]) => mockOpenDatabaseAsync(...args) }));

/** A fresh schema module per test: openDatabase is memoised per module instance. */
function loadOpenDatabase(): typeof import('@/db/schema').openDatabase {
  let open!: typeof import('@/db/schema').openDatabase;
  jest.isolateModules(() => {
    open = jest.requireActual<typeof import('@/db/schema')>('@/db/schema').openDatabase;
  });
  return open;
}

beforeEach(() => {
  mockOpenDatabaseAsync.mockReset();
});

describe('openDatabase', () => {
  it('opens the database once for concurrent callers', async () => {
    const db = { name: 'babytrack.db' };
    mockOpenDatabaseAsync.mockResolvedValue(db);
    const openDatabase = loadOpenDatabase();

    const results = await Promise.all([openDatabase(), openDatabase(), openDatabase()]);

    expect(mockOpenDatabaseAsync).toHaveBeenCalledTimes(1);
    expect(mockOpenDatabaseAsync).toHaveBeenCalledWith('babytrack.db');
    expect(results).toEqual([db, db, db]);
  });

  it('retries after a failed open', async () => {
    const db = { name: 'babytrack.db' };
    mockOpenDatabaseAsync.mockRejectedValueOnce(new Error('ERR_OPEN_DATABASE')).mockResolvedValue(db);
    const openDatabase = loadOpenDatabase();

    await expect(openDatabase()).rejects.toThrow('ERR_OPEN_DATABASE');
    await expect(openDatabase()).resolves.toBe(db);
    expect(mockOpenDatabaseAsync).toHaveBeenCalledTimes(2);
  });
});
