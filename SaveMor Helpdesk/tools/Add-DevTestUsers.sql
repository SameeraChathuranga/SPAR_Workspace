-- DEVELOPMENT DATABASE ONLY (SPAR_Lifecycle_Dev). Adds the roles the workflow tests need, with the same training sign-in as trn.agent.
-- Never run this on a live or test-site database.
IF DB_NAME() <> 'SPAR_Lifecycle_Dev' THROW 50000, 'This script is for SPAR_Lifecycle_Dev only.', 1;
DECLARE @cols NVARCHAR(MAX) = (SELECT STRING_AGG(QUOTENAME(name), ',') FROM sys.columns WHERE object_id = OBJECT_ID('hd.Users') AND is_identity = 0 AND name NOT IN ('UserName','Username','Name','Email','Role','OrgId'));
DECLARE @sql NVARCHAR(MAX), @u NVARCHAR(30), @r NVARCHAR(30), @org INT;
DECLARE c CURSOR LOCAL FAST_FORWARD FOR
  SELECT v.u, v.r, CASE WHEN v.r LIKE 'VENDOR%' THEN (SELECT OrgId FROM hd.Users WHERE Username = 'trn.vendor') ELSE (SELECT OrgId FROM hd.Users WHERE Username = 'trn.agent') END
  FROM (VALUES ('trn.coord', 'VENDOR_COORD'), ('trn.sup', 'SPAR_SUPERVISOR'), ('trn.md', 'MD_PROCESSOR')) v(u, r);
OPEN c; FETCH NEXT FROM c INTO @u, @r, @org;
WHILE @@FETCH_STATUS = 0
BEGIN
  IF NOT EXISTS (SELECT 1 FROM hd.Users WHERE Username = @u)
  BEGIN
    SET @sql = N'INSERT hd.Users(Username,Name,Email,Role,OrgId,' + @cols + N') SELECT @u,@n,@e,@r,@org,' + @cols + N' FROM hd.Users WHERE Username=''trn.agent''';
    DECLARE @mail NVARCHAR(100) = @u + N'@example.invalid';
    EXEC sp_executesql @sql, N'@u NVARCHAR(30),@n NVARCHAR(60),@e NVARCHAR(100),@r NVARCHAR(30),@org INT', @u, @u, @mail, @r, @org;
  END
  FETCH NEXT FROM c INTO @u, @r, @org;
END
CLOSE c; DEALLOCATE c;
SELECT Username, Role, OrgId, Status FROM hd.Users WHERE Username LIKE 'trn.%';
