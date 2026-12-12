using Dapper;
using Npgsql;

namespace Spar.Workplace.Data;

/// <summary>Uploaded evidence (photos, job cards, PDFs) kept in the files table instead of inside records.</summary>
public sealed class FileStore
{
    public sealed class FileRow
    {
        public required string Id { get; init; }
        public required string Name { get; init; }
        public required string Mime { get; init; }
        public long Size { get; init; }
        public required string Sha256 { get; init; }
        public required byte[] Content { get; init; }
        public required string UploadedBy { get; init; }
        public DateTime UploadedAt { get; init; }
    }

    private readonly Db _db;
    public FileStore(Db db) => _db = db;

    public static Task InsertAsync(NpgsqlConnection c, NpgsqlTransaction tx, FileRow f) => c.ExecuteAsync("""
        INSERT INTO files (id, name, mime, size, sha256, content, uploaded_by, uploaded_at)
          VALUES (@Id, @Name, @Mime, @Size, @Sha256, @Content, @UploadedBy, @UploadedAt) ON CONFLICT (id) DO NOTHING
        """, f, tx);

    public async Task<FileRow?> GetAsync(string id)
    {
        await using var c = await _db.OpenAsync();
        return await c.QuerySingleOrDefaultAsync<FileRow>("SELECT id, name, mime, size, sha256, content, uploaded_by, uploaded_at FROM files WHERE id = @id", new { id });
    }
}
