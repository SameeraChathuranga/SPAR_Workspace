using Dapper;
using Microsoft.Data.SqlClient;

namespace Spar.Lifecycle.Data;

/// <summary>Uploaded evidence (photos, job cards, PDFs) kept in dbo.Files instead of inside records.</summary>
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

    public static Task InsertAsync(SqlConnection c, SqlTransaction tx, FileRow f) => c.ExecuteAsync("""
        IF NOT EXISTS (SELECT 1 FROM dbo.Files WHERE Id=@Id)
        INSERT dbo.Files(Id,Name,Mime,Size,Sha256,Content,UploadedBy,UploadedAt) VALUES(@Id,@Name,@Mime,@Size,@Sha256,@Content,@UploadedBy,@UploadedAt)
        """, f, tx);

    public async Task<FileRow?> GetAsync(string id)
    {
        await using var c = await _db.OpenAsync();
        return await c.QuerySingleOrDefaultAsync<FileRow>("SELECT Id,Name,Mime,Size,Sha256,Content,UploadedBy,UploadedAt FROM dbo.Files WHERE Id=@id", new { id });
    }
}
