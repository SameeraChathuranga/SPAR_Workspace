/* Bring the live SPAR databases back after "Recovery Pending" (23 Oct 2026, SQL Server ran out of memory while
   re-opening them) and stop them closing themselves when idle.
   Before running: close Word and unused browser tabs so the PC has free memory.
   Run in SQL Server Management Studio: File > Open > this file, then Execute (F5). */
SET NOCOUNT ON;

ALTER DATABASE [SPAR_Lifecycle_20261012_0009] SET ONLINE;   -- the corporate system
ALTER DATABASE [SPAR_Lifecycle] SET ONLINE;                 -- the SaveMor Partner Helpdesk
GO
ALTER DATABASE [SPAR_Lifecycle_20261012_0009] SET AUTO_CLOSE OFF;
ALTER DATABASE [SPAR_Lifecycle] SET AUTO_CLOSE OFF;
ALTER DATABASE [SPAR_Lifecycle_Test] SET AUTO_CLOSE OFF;
ALTER DATABASE [SPAR_Lifecycle_Dev] SET AUTO_CLOSE OFF;
GO
-- health check: "Messages" stays empty when everything is fine
DBCC CHECKDB([SPAR_Lifecycle_20261012_0009]) WITH NO_INFOMSGS;
DBCC CHECKDB([SPAR_Lifecycle]) WITH NO_INFOMSGS;
GO
SELECT name, state_desc AS [state], is_auto_close_on AS [auto close] FROM sys.databases WHERE name LIKE 'SPAR_Lifecycle%' ORDER BY name;
