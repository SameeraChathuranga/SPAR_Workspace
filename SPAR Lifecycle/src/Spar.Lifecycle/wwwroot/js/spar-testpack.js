/* SPAR Lifecycle – Test pack (Administration › Data administration, TEST SITE ONLY).
   One Excel workbook to check the whole system:
     Read me · Test users (user name + password per role / function) · Employees · Approvers (approval positions and department
     heads → designations) · Assets · SIM cards · Suppliers · Budgets · Test cases (steps, expected result, Pass / Fail column).
   "Download test pack" builds the workbook with new random passwords; "Load test pack" reads that workbook (after any edits) and
   creates what is missing through the normal records: employees with registerEmployee, user accounts with roles and scope like
   Access › User accounts, passwords through the server (api/auth/password – hashed there), items, assignments, suppliers, budgets.
   Nothing that already exists is changed, except the passwords of the test accounts in the file (codes starting TST / V-TST),
   which are set again so the file always matches. It refuses to run on the live site, and needs DATA_ADMIN. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined') return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const list = k => (DB[k] || (DB[k] = []));
  const low = s => String(s == null ? '' : s).trim().toLowerCase();
  const byName = (c, v) => { const t = low(v); if (!t) return null; return list(c).find(x => low(x.name) === t || low(x.id) === t || low(x.code) === t) || null; };

  /* ------------------------------------------------------------------ the test people (fictional) */
  // [employeeId, full name, initials name, F/M, designation, department, location, roles, scope, reports to, use it to test]
  const PEOPLE = [
    ['TST001', 'Dilhani Wickramasinghe', 'D. Wickramasinghe', 'F', 'Chief Executive Officer', 'Administration', 'Head Office', 'HOO', 'ALL', '', 'CEO approval of every CAPEX and of projects; management dashboards (CEO tab)'],
    ['TST002', 'Prasanna Gunasekara', 'P. Gunasekara', 'M', 'Chief Operating Officer', 'Store Operations', 'Head Office', 'HOO', 'ALL', 'TST001', 'COO approvals (projects, store improvement and marketing above the limit)'],
    ['TST003', 'Nirosha Abeysekera', 'N. Abeysekera', 'F', 'Director – Commercial', 'Finance', 'Head Office', 'STAFF', 'ALL', 'TST001', 'Director – Commercial approval of CAPEX'],
    ['TST004', 'Chathura Ranasinghe', 'C. Ranasinghe', 'M', 'Finance Manager', 'Finance', 'Head Office', 'FIN_MANAGER', 'ALL', 'TST003', 'Head of Finance review (budget line, adequacy of funds), invoice approval, close requests, record payments'],
    ['TST005', 'Hiruni Senaratne', 'H. Senaratne', 'F', 'Finance Officer', 'Finance', 'Head Office', 'FIN_OFFICER', 'ALL', 'TST004', 'Invoices, payment control, closing requests'],
    ['TST006', 'Kavindu Herath', 'K. Herath', 'M', 'Budget Controller', 'Finance', 'Head Office', 'BUDGET_CONTROLLER', 'ALL', 'TST004', 'Budgets, budget approval, over-budget decisions'],
    ['TST007', 'Sanduni Rajapaksha', 'S. Rajapaksha', 'F', 'Fixed Assets Accountant', 'Finance', 'Head Office', 'FINANCE', 'ALL', 'TST004', 'Asset values and depreciation'],
    ['TST008', 'Malsha Dissanayake', 'M. Dissanayake', 'F', 'HR Manager', 'Human Resources', 'Head Office', 'HR_REG', 'ALL', 'TST001', 'HR Manager approvals (recruitment, training); register employees'],
    ['TST009', 'Tharaka Bandara', 'T. Bandara', 'M', 'HR Executive', 'Human Resources', 'Head Office', 'HR_REG', 'ALL', 'TST008', 'Register employees (NIC / passport), create designations, transfers, separations'],
    ['TST010', 'Lahiru Wijesinghe', 'L. Wijesinghe', 'M', 'Head of IT', 'Information Technology', 'Head Office', 'IT_ADMIN', 'ALL', 'TST001', 'Head of IT: IT helpdesk lead, access approvals, IT department CAPEX, Head of IT recommendation'],
    ['TST011', 'Isuru Kumarasinghe', 'I. Kumarasinghe', 'M', 'IT Executive', 'Information Technology', 'Head Office', 'IT_USER', 'ALL', 'TST010', 'IT technician: tickets, provisioning, issue / return of equipment, disposal'],
    ['TST012', 'Pavithra Samarasekara', 'P. Samarasekara', 'F', 'Asset Officer', 'Asset Management', 'Head Office', 'ASSET_OFF', 'ALL', 'TST004', 'Asset register, purchase requests (order / receive), disposal, SIM register'],
    ['TST013', 'Ravindu Jayasuriya', 'R. Jayasuriya', 'M', 'Procurement Manager', 'Administration', 'Head Office', 'ASSET_OFF', 'ALL', 'TST003', 'Procurement: vendor registration review, purchase orders for approved CAPEX'],
    ['TST014', 'Shehani Peiris', 'S. Peiris', 'F', 'Marketing Manager', 'Administration', 'Head Office', 'STAFF', 'ALL', 'TST002', 'Marketing requests (Marketing Manager approval)'],
    ['TST015', 'Nuwan Liyanage', 'N. Liyanage', 'M', 'Head of Operations', 'Store Operations', 'Head Office', 'HOO', 'ALL', 'TST002', 'Both helpdesks (IT + Maintenance), checklists, store operations, dashboards'],
    ['TST016', 'Sachini Fonseka', 'S. Fonseka', 'F', 'Operations Manager', 'Store Operations', 'Head Office', 'OPS_MGR', 'ALL', 'TST015', 'Operations approvals (store improvement), checklist templates'],
    ['TST017', 'Ashan Mendis', 'A. Mendis', 'M', 'Regional Manager', 'Store Operations', 'Head Office', 'REG_MGR', 'REGION:Colombo Metro', 'TST016', 'Regional Manager of Colombo Metro: store improvement approval, access approvals, region-only data'],
    ['TST018', 'Gayan Perera', 'G. Perera', 'M', 'Store Manager', 'Store Operations', 'SPAR Kollupitiya', 'STORE_MGR', 'STORE', 'TST017', 'Store Manager Kollupitiya: report issues, approvals at the store, store-only data'],
    ['TST019', 'Madhavi Silva', 'M. Silva', 'F', 'Store Manager', 'Store Operations', 'SPAR Kandy', 'STORE_MGR', 'STORE', 'TST016', 'Store Manager Kandy: must NOT see Kollupitiya records'],
    ['TST020', 'Kasuni Ratnayake', 'K. Ratnayake', 'F', 'Store Administrator', 'Store Operations', 'SPAR Kollupitiya', 'STORE_ADMIN', 'STORE', 'TST018', 'Store admin: access requests, cashier shifts, raise requests'],
    ['TST021', 'Dinesh Kumara', 'D. Kumara', 'M', 'Cashier', 'Store Operations', 'SPAR Kollupitiya', 'STAFF', 'STORE', 'TST018', 'Self-service user: report an issue, my profile, my requests'],
    ['TST022', 'Roshan Ekanayake', 'R. Ekanayake', 'M', 'Maintenance Manager', 'Administration', 'Head Office', 'FM_MGR', 'ALL', 'TST015', 'Maintenance helpdesk manager: assign maintenance jobs; must NOT see IT tickets'],
    ['TST023', 'Sampath Rathnayake', 'S. Rathnayake', 'M', 'Maintenance Technician', 'Administration', 'Head Office', 'FM_TECH', 'ALL', 'TST022', 'Maintenance technician: work on maintenance jobs, job card'],
    ['TST024', 'Hasitha Gamage', 'H. Gamage', 'M', 'Administration Officer', 'Administration', 'Head Office', 'ADMIN_OFF', 'ALL', 'TST003', 'Administration: customer care, gate passes'],
    ['TST025', 'Upul Karunaratne', 'U. Karunaratne', 'M', 'Security Officer', 'Security', 'Head Office', 'SEC_OFF', 'ALL', 'TST024', 'Security: gate passes out / in'],
    ['TST026', 'Nadeeka Amarasinghe', 'N. Amarasinghe', 'F', 'Internal Auditor', 'Finance', 'Head Office', 'AUDITOR', 'ALL', 'TST001', 'Read-only auditor: reports, audit trail, About System; must not be able to change anything'],
    // employees without a login – for HR, issue / return, transfer and separation tests
    ['TST101', 'Chamodi Weerasinghe', 'C. Weerasinghe', 'F', 'Cashier', 'Store Operations', 'SPAR Kollupitiya', '', '', 'TST018', ''],
    ['TST102', 'Kalana Rodrigo', 'K. Rodrigo', 'M', 'Floor Supervisor', 'Store Operations', 'SPAR Kollupitiya', '', '', 'TST018', ''],
    ['TST103', 'Iresha Wanigasekara', 'I. Wanigasekara', 'F', 'Cashier', 'Store Operations', 'SPAR Kandy', '', '', 'TST019', ''],
    ['TST104', 'Pradeep Hettiarachchi', 'P. Hettiarachchi', 'M', 'Floor Supervisor', 'Store Operations', 'SPAR Kandy', '', '', 'TST019', ''],
    ['TST105', 'Thilini Gunawardena', 'T. Gunawardena', 'F', 'Cashier', 'Store Operations', 'SPAR Galle', '', '', 'TST016', ''],
    ['TST106', 'Mahesh Kodituwakku', 'M. Kodituwakku', 'M', 'Store Manager', 'Store Operations', 'SPAR Galle', '', '', 'TST016', ''],
    ['TST107', 'Anjali Ranaweera', 'A. Ranaweera', 'F', 'Cashier', 'Store Operations', 'SPAR Havelock City', '', '', 'TST017', ''],
    ['TST108', 'Buddhika Jayalath', 'B. Jayalath', 'M', 'Store Manager', 'Store Operations', 'SPAR Havelock City', '', '', 'TST017', ''],
    ['TST109', 'Ishara Pathirana', 'I. Pathirana', 'F', 'HR Executive', 'Human Resources', 'Head Office', '', '', 'TST008', ''],
    ['TST110', 'Chanaka Munasinghe', 'C. Munasinghe', 'M', 'IT Executive', 'Information Technology', 'Head Office', '', '', 'TST010', ''],
  ];
  const DEPT_OF_DESIG = { 'Chief Executive Officer': 'Administration', 'Chief Operating Officer': 'Store Operations', 'Director – Commercial': 'Finance', 'Finance Manager': 'Finance', 'Finance Officer': 'Finance', 'Budget Controller': 'Finance', 'Fixed Assets Accountant': 'Finance', 'Internal Auditor': 'Finance', 'HR Manager': 'Human Resources', 'Head of IT': 'Information Technology', 'Procurement Manager': 'Administration', 'Marketing Manager': 'Administration', 'Maintenance Manager': 'Administration', 'Maintenance Technician': 'Administration' };
  const APPROVERS = [['Position', 'CEO', 'Chief Executive Officer'], ['Position', 'COO', 'Chief Operating Officer'], ['Position', 'DIR_COMM', 'Director – Commercial'], ['Position', 'FIN_MGR', 'Finance Manager'], ['Position', 'HR_MGR', 'HR Manager'], ['Position', 'IT_MGR', 'Head of IT'],
    ['Position', 'PROC_MGR', 'Procurement Manager'], ['Position', 'MKT_MGR', 'Marketing Manager'], ['Position', 'HOO', 'Head of Operations'], ['Position', 'OPS_MGR', 'Operations Manager'], ['Position', 'REG_MGR', 'Regional Manager'], ['Position', 'STORE_MGR', 'Store Manager'],
    ['Department head', 'Information Technology', 'Head of IT'], ['Department head', 'Finance', 'Finance Manager'], ['Department head', 'Human Resources', 'HR Manager'], ['Department head', 'Administration', 'Chief Executive Officer'], ['Department head', 'Asset Management', 'Finance Manager'], ['Department head', 'Security', 'Administration Officer']];
  // [tag, name, type, brand, model, serial, location, department, purchase date, cost, warranty end, issued to]
  const ASSETS = [
    ['TST-LAP-001', 'Dell Latitude 5440', 'Laptop', 'Dell', 'Latitude 5440', 'TSTDL5440001', 'Head Office', 'Information Technology', '2025-04-10', 395000, '2028-04-09', 'TST010'],
    ['TST-LAP-002', 'Dell Latitude 5440', 'Laptop', 'Dell', 'Latitude 5440', 'TSTDL5440002', 'Head Office', 'Information Technology', '2025-04-10', 395000, '2028-04-09', 'TST011'],
    ['TST-LAP-003', 'HP EliteBook 840 G10', 'Laptop', 'HP', 'EliteBook 840 G10', 'TSTHP840003', 'Head Office', 'Finance', '2025-06-02', 420000, '2028-06-01', 'TST004'],
    ['TST-LAP-004', 'HP EliteBook 840 G10', 'Laptop', 'HP', 'EliteBook 840 G10', 'TSTHP840004', 'Head Office', 'Human Resources', '2025-06-02', 420000, '2028-06-01', 'TST008'],
    ['TST-LAP-005', 'Lenovo ThinkPad E14', 'Laptop', 'Lenovo', 'ThinkPad E14', 'TSTLNE14005', 'Head Office', 'Store Operations', '2024-11-15', 310000, '2026-11-14', 'TST017'],
    ['TST-LAP-006', 'Lenovo ThinkPad E14', 'Laptop', 'Lenovo', 'ThinkPad E14', 'TSTLNE14006', 'Head Office', 'Information Technology', '2025-09-01', 315000, '2028-08-31', ''],
    ['TST-LAP-007', 'Dell Latitude 3420', 'Laptop', 'Dell', 'Latitude 3420', 'TSTDL3420007', 'Head Office', 'Information Technology', '2023-03-20', 245000, '2025-03-19', ''],
    ['TST-DSK-001', 'HP ProDesk 400 G9', 'Desktop computer', 'HP', 'ProDesk 400 G9', 'TSTHPPD001', 'SPAR Kollupitiya', 'Store Operations', '2024-08-12', 210000, '2027-08-11', 'TST020'],
    ['TST-DSK-002', 'HP ProDesk 400 G9', 'Desktop computer', 'HP', 'ProDesk 400 G9', 'TSTHPPD002', 'SPAR Kandy', 'Store Operations', '2024-08-12', 210000, '2027-08-11', 'TST019'],
    ['TST-MON-001', 'Dell 24" monitor P2422H', 'Monitor', 'Dell', 'P2422H', 'TSTP2422001', 'SPAR Kollupitiya', 'Store Operations', '2024-08-12', 48000, '2027-08-11', 'TST020'],
    ['TST-POS-001', 'POS terminal – lane 1', 'POS terminal', 'Posiflex', 'XT-4015', 'TSTPOS001', 'SPAR Kollupitiya', 'Store Operations', '2024-02-01', 285000, '2027-01-31', ''],
    ['TST-POS-002', 'POS terminal – lane 2', 'POS terminal', 'Posiflex', 'XT-4015', 'TSTPOS002', 'SPAR Kollupitiya', 'Store Operations', '2024-02-01', 285000, '2027-01-31', ''],
    ['TST-POS-003', 'POS terminal – lane 1', 'POS terminal', 'Posiflex', 'XT-4015', 'TSTPOS003', 'SPAR Kandy', 'Store Operations', '2024-05-20', 285000, '2027-05-19', ''],
    ['TST-RPR-001', 'Receipt printer – lane 1', 'Receipt printer', 'Epson', 'TM-T82X', 'TSTEPS001', 'SPAR Kollupitiya', 'Store Operations', '2024-02-01', 42000, '2026-01-31', ''],
    ['TST-RPR-002', 'Receipt printer – lane 1', 'Receipt printer', 'Epson', 'TM-T82X', 'TSTEPS002', 'SPAR Kandy', 'Store Operations', '2024-05-20', 42000, '2026-05-19', ''],
    ['TST-HHT-001', 'Handheld scanner', 'Handheld scanner', 'Zebra', 'TC21', 'TSTZTC21001', 'SPAR Kollupitiya', 'Store Operations', '2025-01-08', 165000, '2027-01-07', 'TST102'],
    ['TST-HHT-002', 'Handheld scanner', 'Handheld scanner', 'Zebra', 'TC21', 'TSTZTC21002', 'SPAR Kandy', 'Store Operations', '2025-01-08', 165000, '2027-01-07', ''],
    ['TST-LPR-001', 'Label printer', 'Label printer', 'Zebra', 'ZD421', 'TSTZD421001', 'SPAR Kollupitiya', 'Store Operations', '2024-10-03', 98000, '2026-10-02', ''],
    ['TST-UPS-001', 'UPS 3 kVA – server rack', 'UPS', 'APC', 'SRT3000', 'TSTAPC001', 'SPAR Kollupitiya', 'Store Operations', '2023-07-14', 310000, '2026-07-13', ''],
    ['TST-UPS-002', 'UPS 3 kVA – server rack', 'UPS', 'APC', 'SRT3000', 'TSTAPC002', 'SPAR Kandy', 'Store Operations', '2023-07-14', 310000, '2026-07-13', ''],
    ['TST-RTR-001', 'Branch router', 'Router', 'Cisco', 'ISR 1111', 'TSTCISR001', 'SPAR Kollupitiya', 'Information Technology', '2023-05-05', 260000, '2026-05-04', ''],
    ['TST-SWT-001', '24-port managed switch', 'Network switch', 'Cisco', 'CBS350-24', 'TSTCBS001', 'Head Office', 'Information Technology', '2024-03-18', 145000, '2027-03-17', ''],
    ['TST-TAB-001', 'Samsung Galaxy Tab A9', 'Tablet', 'Samsung', 'Galaxy Tab A9', 'TSTSGT001', 'Head Office', 'Store Operations', '2025-07-01', 78000, '2026-06-30', 'TST016'],
    ['TST-PHN-001', 'Samsung Galaxy A35', 'Mobile phone', 'Samsung', 'Galaxy A35', 'TSTSGA35001', 'Head Office', 'Store Operations', '2025-07-01', 112000, '2026-06-30', 'TST017'],
  ];
  // [tag, mobile number, provider, connection type, plan, monthly rental, location, issued to]
  const SIMS = [['TST-SIM-001', '0779 900 101', 'Dialog', 'VD', 'Corporate 2500', 2500, 'Head Office', 'TST017'], ['TST-SIM-002', '0779 900 102', 'Dialog', 'VD', 'Corporate 2500', 2500, 'SPAR Kollupitiya', 'TST018'],
    ['TST-SIM-003', '0719 900 103', 'SLT-Mobitel', 'VD', 'Business 1990', 1990, 'SPAR Kandy', 'TST019'], ['TST-SIM-004', '0779 900 104', 'Dialog', 'VOICE', 'Corporate 1200', 1200, 'Head Office', 'TST010'],
    ['TST-SIM-005', '0789 900 105', 'Hutch', 'DATA', 'Data 40GB', 1500, 'SPAR Kollupitiya', ''], ['TST-SIM-006', '0779 900 106', 'Dialog', 'VD', 'Corporate 2500', 2500, 'Head Office', '']];
  const SUPPLIERS = [['TSTS01', 'Kapsule IT (Private) Ltd (test)', 'Nimal Fernando', '011 255 0101', 'sales@kapsule.example', 'Colombo 03', 'Yes', 'Yes', 5],
    ['TSTS02', 'SRS Ventures (Pvt) Ltd (test)', 'Ruwan Silva', '011 255 0102', 'info@srsventures.example', 'Colombo 05', 'No', 'No', 7], ['TSTS03', 'Fusion Technologies (test)', 'Kamal Jayasena', '011 255 0103', 'hello@fusiontech.example', 'Nugegoda', 'Yes', 'No', 4],
    ['TSTS04', 'CoolAir Refrigeration Services (test)', 'Sunil Perera', '011 255 0104', 'service@coolair.example', 'Kelaniya', 'Yes', 'No', 2], ['TSTS05', 'Lanka Shopfitters (test)', 'Asela Gunaratne', '011 255 0105', 'projects@shopfit.example', 'Kandy', 'Yes', 'No', 10]];
  // [budget no., name, type, department, amount]
  const BUDGETS = [['BUD-TST-01', 'IT capital expenditure', 'ANNUAL_DEPT', 'Information Technology', 6000000], ['BUD-TST-02', 'Store improvement and refurbishment', 'ANNUAL_DEPT', 'Store Operations', 12000000],
    ['BUD-TST-03', 'Finance operating expenses', 'ANNUAL_OPEX', 'Finance', 2500000], ['BUD-TST-04', 'Training and development', 'ANNUAL_DEPT', 'Human Resources', 1500000], ['BUD-TST-05', 'Marketing campaigns', 'ANNUAL_DEPT', 'Administration', 4000000]];

  /* ------------------------------------------------------------------ test cases: [id, module, function, test user, steps, expected result] */
  const TC = [
    ['GEN-01', 'General', 'Sign in', 'Any test user', 'Sign in with the user name and password from “Test users”. Read and accept the privacy notice the first time.', 'The dashboard opens with the user’s name and role at the top right.'],
    ['GEN-02', 'General', 'Wrong password lock', 'TST021', 'Enter a wrong password 5 times.', 'The account is locked for 15 minutes; the message says so. (An admin can unlock it in Access › User accounts.)'],
    ['GEN-03', 'General', 'Change password', 'TST021', 'Account menu › Change my password: enter the current and a new password (10+ characters, letters and digits).', 'Password changed; the next sign-in needs the new password. Update the Excel.'],
    ['GEN-04', 'General', 'Search', 'TST009', 'Click Search (Ctrl+K) and type “Kollupitiya”, then an employee name.', 'Matching screens, people and records are listed; clicking opens them.'],
    ['GEN-05', 'General', 'Language', 'Any test user', 'Switch the language to සිංහල, then தமிழ், then English.', 'Menus and labels change; data stays the same.'],
    ['GEN-06', 'General', 'Mobile app', 'TST018', 'Open the system on a phone (or narrow the browser window).', 'Bottom bar with Home, Report, Approvals, Menu; tables show as cards.'],
    ['GEN-07', 'General', 'Help Centre', 'Any test user', 'Open Help › Help Centre and the User Guide.', 'Guides shown are only for screens the user can use.'],
    ['GEN-08', 'General', 'About System', 'TST026', 'Administration › About System: open every tab.', 'Version, build, environment = Test, statistics, modules, release notes, health and documentation are shown. No Manage tab for the auditor.'],
    ['SEC-01', 'Security', 'Store data only', 'TST019', 'Open People › Employees, Helpdesk tickets and Assets.', 'Only SPAR Kandy records are listed – nothing from Kollupitiya.'],
    ['SEC-02', 'Security', 'Region data only', 'TST017', 'Open People › Employees and Assets.', 'Only Colombo Metro stores are listed.'],
    ['SEC-03', 'Security', 'IT and Maintenance kept apart', 'TST022', 'Open the helpdesk queues.', 'Only maintenance jobs are shown; IT tickets are not visible.'],
    ['SEC-04', 'Security', 'Read-only auditor', 'TST026', 'Try to edit an employee or an asset.', 'No edit buttons; any change is refused.'],
    ['SEC-05', 'Security', 'No administration for store users', 'TST018', 'Look for the Administration menu.', 'Administration is not shown.'],
    ['SEC-06', 'Security', 'Own approval not allowed', 'TST018', 'Raise a request where you would be the approver.', 'The system does not let you approve your own request (the next approver or backup is used).'],
    ['PPL-01', 'People', 'Register employee (NIC)', 'TST009', 'People › Employees › Register employee. Enter a new NIC (e.g. 199734512345), Check NIC, fill Person (Personal mobile number is required) and Employment, save.', 'Employee created with the date of birth and gender from the NIC; Personal email address and office contacts are optional.'],
    ['PPL-02', 'People', 'Duplicate NIC', 'TST009', 'Register again with the NIC of an existing employee (any TST employee).', 'The system stops you and shows the existing employee.'],
    ['PPL-03', 'People', 'Create designation during registration', 'TST009', 'In registration click “+ Create new designation”, enter “Assistant Marketing Executive”, save.', 'Designation added to Master data › Designations and selected; you stay in the registration.'],
    ['PPL-04', 'People', 'Foreign employee (passport)', 'TST009', 'Register a foreign national with a passport (Foreign national tab).', 'Asked for your password; without approval rights it goes to Identity Approvals.'],
    ['PPL-05', 'People', 'Contact validation', 'TST009', 'Enter Personal mobile number “12345” and Office email “abc”, save.', 'Clear error messages; nothing is saved until corrected.'],
    ['PPL-06', 'People', 'Update employment', 'TST008', 'Open TST101 › Update employment: change the designation, add an office mobile number.', 'Saved with a history event; the employee page shows the contact details.'],
    ['PPL-07', 'People', 'Transfer', 'TST009', 'Transfer TST103 from SPAR Kandy to SPAR Galle.', 'Transfer goes for approval; after approval the employment location changes.'],
    ['PPL-08', 'People', 'Separation and clearance', 'TST009', 'Start a separation for TST102 (has a handheld scanner).', 'Clearance lists the scanner to return; the separation cannot finish until it is returned.'],
    ['PPL-09', 'People', 'Rejoin', 'TST009', 'After PPL-08 finishes, register TST102’s NIC again.', 'Offered “Register as rejoined employee” with a new Employee ID.'],
    ['ACC-01', 'Access', 'Access request', 'TST020', 'Access › New access request for TST101: POS login.', 'Request created; it goes to the approver set in the workflow.'],
    ['ACC-02', 'Access', 'Approve access request', 'TST017', 'Access › Approvals: approve the request from ACC-01.', 'Approved; IT provisioning gets a task.'],
    ['ACC-03', 'Access', 'Provisioning', 'TST011', 'Access › IT provisioning: complete the POS login task.', 'Account recorded for TST101; the request is completed.'],
    ['ACC-04', 'Access', 'User account', 'TST010', 'Access › User accounts: create an account for TST110 with the IT User role.', 'A temporary password is shown; the user must change it at first sign-in.'],
    ['ACC-05', 'Access', 'Permission groups', 'TST010', 'Administration › Permission Groups: open a group, view members.', 'Groups list permissions and members; changes are audited.'],
    ['ITM-01', 'Issued items', 'Issue equipment', 'TST011', 'Issue TST-LAP-006 to TST009.', 'Laptop shows as issued to TST009; employee page lists it.'],
    ['ITM-02', 'Issued items', 'Return equipment', 'TST011', 'Return TST-HHT-001 from TST102 in good condition.', 'Scanner back in stock; history kept.'],
    ['ITM-03', 'Issued items', 'IT forms', 'TST011', 'Fill the IT Asset Receipt (IT-F-003) for TST-LAP-006 and let TST009 confirm.', 'Form completed with the receipt; printable in the controlled layout.'],
    ['AST-01', 'Assets', 'Asset register', 'TST012', 'Asset management › Asset register: filter by SPAR Kollupitiya; open TST-POS-001.', 'Asset page with details, lifecycle, warranty and history.'],
    ['AST-02', 'Assets', 'Warranty expired', 'TST012', 'Find TST-LAP-007 (warranty ended 2025).', 'Shown as out of warranty in the register / dashboard.'],
    ['AST-03', 'Assets', 'Asset purchase request', 'TST018', 'Asset purchase requests › New: 1 receipt printer for Kollupitiya.', 'Request sent for approval.'],
    ['AST-04', 'Assets', 'Order and receive', 'TST012', 'Approve (as TST010 if needed), mark ordered with a PO number, then received.', 'Status moves Approved → Ordered → Received.'],
    ['AST-05', 'Assets', 'Disposal', 'TST011', 'Request disposal of TST-LAP-007.', 'Disposal request created; data-bearing devices ask for a destruction certificate.'],
    ['AST-06', 'Assets', 'SIM register', 'TST012', 'Registers › SIM cards: open TST-SIM-005 and issue it to TST020.', 'SIM issued; Phone Directory shows the number for TST020.'],
    ['AST-07', 'Assets', 'Depreciation', 'TST007', 'Open asset depreciation / values.', 'Book values are calculated from cost and useful life.'],
    ['HD-01', 'Helpdesk', 'Report an IT issue', 'TST018', 'Report Issue › IT Related › choose the type (e.g. POS) › choose TST-POS-001 › describe › send.', 'Ticket created at SPAR Kollupitiya, visible to IT, not to Maintenance.'],
    ['HD-02', 'Helpdesk', 'Report a maintenance issue', 'TST018', 'Report Issue › Maintenance › “AC-Water leak” › send.', 'Maintenance ticket created; visible to TST022, not to IT.'],
    ['HD-03', 'Helpdesk', 'Assign and resolve (IT)', 'TST011', 'Take the ticket from HD-01, add a comment, resolve it.', 'Status and SLA update; the reporter is notified.'],
    ['HD-04', 'Helpdesk', 'Maintenance job card', 'TST023', 'Open the ticket from HD-02, print the job card, resolve.', 'Job card prints; ticket resolved.'],
    ['HD-05', 'Helpdesk', 'Combined view', 'TST015', 'Helpdesk Analytics: IT, Maintenance and All tabs.', 'Each tab shows only its division; All shows both.'],
    ['HD-06', 'Helpdesk', 'Customer satisfaction', 'TST018', 'Rate the resolved ticket.', 'Rating saved and shown in reports.'],
    ['HD-07', 'Helpdesk', 'Knowledge base', 'TST011', 'Search the knowledge base for “printer”.', 'Articles and guides are listed.'],
    ['OPS-01', 'Store operations', 'Checklist', 'TST018', 'Checklists & Audits › To do: complete the daily store checklist, fail one item with a note.', 'Run saved; the failed item can raise a ticket linked to the run.'],
    ['OPS-02', 'Store operations', 'Checklist review', 'TST016', 'Review the run from OPS-01.', 'Review recorded; store compliance score updates.'],
    ['OPS-03', 'Store operations', 'Cashier shift', 'TST020', 'Cashier shifts: open and close a shift for TST021 with a small shortage.', 'Shortage recorded; recovery follows the rules.'],
    ['OPS-04', 'Customer care', 'Customer feedback', 'TST024', 'Customer care: record a complaint for SPAR Kollupitiya and close it.', 'Complaint tracked to closure.'],
    ['REQ-01', 'Requests', 'CAPEX – IT department', 'TST011', 'Documents & Requests › Request Catalogue › Capital Expenditure Authorization Form. Department = Information Technology, item type IT, 3 quotations, cost lines (e.g. 3 × 115,000), payment terms. Submit.', 'Route shown before submit: Head of Department (Head of IT) → Director – Commercial → Head of Finance → CEO. VAT 18% and total including VAT calculated.'],
    ['REQ-02', 'Requests', 'CAPEX approvals', 'TST010, TST003, TST004, TST001', 'Approve in turn: TST010 (HoD), TST003 (Director – Commercial), TST004 completes Finance review (budget line BUD-TST-01, funds, capex category, depreciation), TST001 (CEO).', 'Each sees it in Approvals; after the CEO it is Completed and the amount is committed to BUD-TST-01.'],
    ['REQ-03', 'Requests', 'CAPEX – other department', 'TST018', 'Raise a CAPEX for Store Operations (Kollupitiya), item type Furniture.', 'Only the Store Operations route is shown – no Head of IT stage.'],
    ['REQ-04', 'Requests', 'Fewer than 3 quotations', 'TST018', 'CAPEX with 2 quotations and no reason.', 'Submit is refused until the reason (and justification if not the lowest) is entered.'],
    ['REQ-05', 'Requests', 'Purchase request from CAPEX', 'TST011', 'Open the completed CAPEX › Raise purchase request.', 'An approved asset purchase request is created with the items and the chosen supplier.'],
    ['REQ-06', 'Requests', 'Payment control', 'TST004', 'Completed CAPEX › Payment documents (tick PO, delivery, invoice) › Record payment for the full amount including VAT.', 'Balance becomes 0; the printout shows the payment control summary on page 2.'],
    ['REQ-07', 'Requests', 'Close CAPEX', 'TST005', 'Close request with the actual cost.', 'Budget commitment closed; CAPEX register shows actual and variance.'],
    ['REQ-08', 'Requests', 'Print CAPEX', 'TST004', 'Print / PDF the CAPEX.', 'Items 1–6 at the top, numbered fields, Approval with EMP numbers; Finance department use only on page 2.'],
    ['REQ-09', 'Requests', 'OPEX', 'TST005', 'Raise an OPEX request (service), Finance review, CEO if above the limit.', 'Route follows the design; budget committed on approval.'],
    ['REQ-10', 'Requests', 'Recruitment', 'TST018', 'Recruitment request: Cashier, new head count.', 'Goes to HoD → HR Manager (TST008) → Finance Manager (TST004) → CEO (TST001, because new head count).'],
    ['REQ-11', 'Requests', 'Training', 'TST009', 'Training request for TST101, fee 75,000.', 'Reporting manager → HR Manager → Finance (fee above 50,000).'],
    ['REQ-12', 'Requests', 'Vendor registration', 'TST013', 'Vendor / Supplier Registration for a new supplier.', 'Procurement → Finance; after approval “Add to Supplier Master” creates the supplier.'],
    ['REQ-13', 'Requests', 'Store improvement', 'TST018', 'Store Improvement Request at Kollupitiya above 500,000.', 'Store Manager → Regional Manager (TST017) → Operations Manager → Finance → COO; maintenance job raised after approval.'],
    ['REQ-14', 'Requests', 'Marketing', 'TST014', 'Marketing request.', 'Marketing Manager → Finance → COO above the limit.'],
    ['REQ-15', 'Requests', 'Reject and withdraw', 'TST001', 'Reject a request with a reason; as the requester, withdraw another before anyone acts.', 'Requester notified; withdrawn request is cancelled.'],
    ['REQ-16', 'Requests', 'Delegation', 'TST004', 'Approval Positions › Delegate my approvals to TST005 for today.', 'TST005 can approve Finance stages; history shows “acting for”.'],
    ['REQ-17', 'Requests', 'Phone approvals', 'TST001', 'On a phone open the Approvals tab and approve with the Approve button.', 'Approved; the count drops.'],
    ['REQ-18', 'Requests', 'Request reports', 'TST004', 'Request Reports: register, turnaround, waiting by position, CAPEX register, delegation log; export Excel and PDF.', 'Figures match the requests made; exports open.'],
    ['FIN-01', 'Finance', 'Budgets', 'TST006', 'Finance › Budgets: open BUD-TST-01 after REQ-02.', 'Committed amount includes the CAPEX; remaining reduced.'],
    ['FIN-02', 'Finance', 'Invoice', 'TST005', 'Register a supplier invoice for TSTS01 against Information Technology and send for approval.', 'Budget check shown; invoice moves through its stages.'],
    ['FIN-03', 'Finance', 'Invoice approval', 'TST004', 'Approve the invoice from FIN-02.', 'Approved; counted as committed / actual in the budget.'],
    ['DOC-01', 'Documents', 'Document library', 'TST008', 'Document Library: open a policy and acknowledge it.', 'Acknowledgement recorded.'],
    ['DOC-02', 'Documents', 'Blank form', 'TST018', 'Request Catalogue › Blank form for CAPEX.', 'Printable blank form including page 2 (Finance use, documents, payment control).'],
    ['ADM-01', 'Administration', 'Department workflow', 'TST010', 'Administration › Workflows › New workflow: “Finance CAPEX”, steps Head of Department + Director – Commercial, tick CAPEX, department Finance. Save.', 'Saved; Finance task and CEO are added automatically; Finance staff now see this route.'],
    ['ADM-02', 'Administration', 'CEO rule', 'TST010', 'Try to save a CAPEX workflow with conditions without the CEO.', 'Refused: every CAPEX must be signed by the CEO.'],
    ['ADM-03', 'Administration', 'Branding', 'TST010', 'Administration › Branding and wording: change the sign-in text, save, sign out.', 'Sign-in page shows the new text.'],
    ['ADM-04', 'Administration', 'Notifications', 'TST010', 'Administration › Notification Channels: send a test e-mail (test site does not send to people unless enabled).', 'Test result shown in the log.'],
    ['ADM-05', 'Administration', 'Audit trail', 'TST026', 'Open the audit trail and filter by today.', 'Every change made in these tests is listed with user and time.'],
    ['ADM-06', 'Administration', 'Test site safety', 'TST010', 'On the LIVE site open Data administration.', 'Reset, clear, import and the test pack are not available on live.'],
    ['RPT-01', 'Insight', 'Management dashboards', 'TST001', 'Management dashboards: CEO, Finance, HR tabs.', 'Requests block shows waiting approvals, commitments and recruitment.'],
    ['RPT-02', 'Insight', 'Report Maker', 'TST015', 'Report Maker: source “Requests and forms”, group by status.', 'Report built; export works.'],
    ['REG-01', 'IT Systems Registry', 'Open the registry', 'TST010', 'Administration › IT Systems Registry: open Overview, Dashboards, Applications, Infrastructure, Source code, Knowledge, By location and Reports.', 'Every tab opens; figures open their lists.'],
    ['REG-02', 'IT Systems Registry', 'Application profile', 'TST010', 'Applications › select SPAR POS › Edit profile: category, status, criticality, business and technical owner (users), vendor, version, hosting, live URL, runs on a server, used at All stores. Save.', 'Application page shows the details, the Open live button and the servers with their IP addresses.'],
    ['REG-03', 'IT Systems Registry', 'Add an application', 'TST010', '+ Add application “TST Backup Tool”, category IT tool, used at Head office.', 'Added to Applications and to Configuration › Applications; shown on the Head Office location.'],
    ['REG-04', 'IT Systems Registry', 'Device details', 'TST010', 'Open a server asset › IT Systems Registry panel › Add registry details: OS, firmware, end of support, rack. Try writing “password: 123” in Notes.', 'The note with a password is refused; without it the details are saved and shown on the asset page.'],
    ['REG-05', 'IT Systems Registry', 'Repository', 'TST010', 'Source code › + Add repository for SPAR POS with build, deploy and release steps (one per line). Then try an address like https://user:pass@github.com/x.', 'Steps are shown numbered on the repository page; the address with a user name and password is refused.'],
    ['REG-06', 'IT Systems Registry', 'Link documents', 'TST010', 'On the application page press “Link documents and articles” and tick a library document and a knowledge article.', 'Both are listed on the application page and on the Knowledge tab; the application leaves “without documentation”.'],
    ['REG-07', 'IT Systems Registry', 'Search', 'TST011', 'Registry search: type two words, e.g. “server head”; then Ctrl+K with an IP address or repository name.', 'Only results matching every word; systems, devices and repositories appear in the global search.'],
    ['REG-08', 'IT Systems Registry', 'View only', 'TST011', 'Open the registry and an application page.', 'Everything is visible; there are no Add / Edit buttons and changes are refused.'],
    ['REG-09', 'IT Systems Registry', 'Store users', 'TST018', 'Look for IT Systems Registry in the menu; press Ctrl+K and search an application name.', 'The registry is not in the menu and no registry results are shown.'],
    ['REG-10', 'IT Systems Registry', 'Reports', 'TST026', 'Registry › Reports: open each report (site sheet for one store) and export PDF and Excel.', 'Six reports with figures; exports open.'],
    ['REG-11', 'IT Systems Registry', 'Leaver hand-over', 'TST008', 'Start a separation for an employee whose user owns an application (set in REG-02); complete every clearance item; try final clearance.', 'Final clearance is refused while the IT systems hand-over is open.'],
    ['REG-12', 'IT Systems Registry', 'Hand over', 'TST010', 'Open the same separation › IT systems hand-over › Hand over to a new owner. Then grant final clearance (TST008).', 'The new owner is shown on the application; final clearance is granted; the hand-over is in the audit trail.'],
  ];

  /* ------------------------------------------------------------------ build the workbook */
  const pad = (n, w) => String(n).padStart(w, '0');
  function newNic(female, used) {
    for (let i = 0; i < 200; i++) {
      const y = 1972 + Math.floor(Math.random() * 30), d = 1 + Math.floor(Math.random() * 360) + (female ? 500 : 0), nic = `${y}${pad(d, 3)}${pad(Math.floor(Math.random() * 100000), 5)}`;
      const p = safe(() => SLNIC.parse(nic), { ok: false }); if (!p.ok || used.has(p.canonical)) continue;
      used.add(p.canonical); return p.display;
    }
    throw new Error('Could not make a test NIC.');
  }
  const mobile = i => `07${[1, 2, 5, 6, 7, 8][i % 6]} ${pad(100 + i * 37 % 900, 3)} ${pad(1000 + i * 791 % 9000, 4)}`;
  const mail = name => name.toLowerCase().replace(/[^a-z ]/g, '').trim().split(/\s+/).join('.');
  function buildPack() {
    const used = new Set(list('employeeMasters').map(m => m.nicNormalized).filter(Boolean));
    const pw = () => { let p = ''; for (let i = 0; i < 8 && !(p.length >= 12 && /[A-Za-z]/.test(p) && /\d/.test(p)); i++) p = (typeof generatePassword === 'function' ? generatePassword() : Math.random().toString(36).slice(2) + 'A9x'); return p; };
    const users = [['User name', 'Password', 'Name', 'Designation', 'Department', 'Location', 'Roles', 'Scope', 'Use it to test']];
    PEOPLE.filter(p => p[7]).forEach(p => users.push([p[0], pw(), p[1], p[4], p[5], p[6], p[7], p[8], p[10]]));
    users.push(['V-TSTS01', pw(), 'Nimal Fernando (Kapsule IT (Private) Ltd (test))', 'Supplier portal', '', '', 'VENDOR', 'Supplier TSTS01', 'Supplier portal: see and update own service jobs only']);
    const fy = safe(() => window.SPAR_BUDGET.currentFy(), new Date().getFullYear());
    const sheets = [
      { name: 'Read me', rows: [['SPAR Lifecycle – test pack'], ['Created', new Date().toLocaleString('en-GB')], ['Use on', 'the TEST site only – never on the live site'], [''],
        ['How to load', '1. Sign in to the TEST site as a data administrator.'], ['', '2. Administration › Data administration › Test pack › Load test pack, and choose this file.'],
        ['', '3. Employees, approvers, assets, SIM cards, suppliers, budgets and the user accounts are created. Existing records are not changed; the passwords of the test accounts are set to the ones in this file.'],
        ['', '4. Sign in with the accounts in “Test users” and work through “Test cases”. Write Pass / Fail / Blocked and notes in the Result columns.'],
        [''], ['Edit before loading', 'You may change names, add rows or remove rows in any sheet. Keep the column headings. Departments, locations, designations and roles are matched by name (or code).'],
        ['Passwords', 'They are test passwords for the test site. Do not reuse them anywhere. If a tester changes a password, write the new one in this file.'],
        ['Personal data', 'All people, numbers and e-mail addresses are fictional (Personal Data Protection Act No. 9 of 2022) – do not replace them with real staff data.'],
        [''], ['Sheets', 'Test users · Employees · Approvers · Assets · SIM cards · Suppliers · Budgets · Test cases']] },
      { name: 'Test users', rows: users },
      { name: 'Employees', rows: [['Employee ID', 'Full name', 'Name with initials', 'NIC', 'Personal mobile number', 'Personal email address', 'Office mobile number', 'Office email address', 'Employment type', 'Joined date', 'Department', 'Designation', 'Location', 'Reports to (Employee ID)']]
        .concat(PEOPLE.map((p, i) => [p[0], p[1], p[2], newNic(p[3] === 'F', used), mobile(i), mail(p[1]) + '@personal.example', p[7] && p[6] === 'Head Office' ? mobile(i + 50) : '', p[7] ? mail(p[1]) + '@spar-test.example' : '', 'Permanent', `${2018 + i % 7}-${pad(1 + i % 12, 2)}-${pad(1 + i * 3 % 27, 2)}`, p[5], p[4], p[6], p[9]])) },
      { name: 'Approvers', rows: [['Type', 'Position code / department', 'Designation']].concat(APPROVERS) },
      { name: 'Assets', rows: [['Asset tag', 'Name', 'Asset type', 'Brand', 'Model', 'Serial number', 'Location', 'Department', 'Purchase date', 'Cost (LKR)', 'Warranty end', 'Issued to (Employee ID)']].concat(ASSETS) },
      { name: 'SIM cards', rows: [['SIM tag', 'Mobile number', 'Provider', 'Connection type', 'Plan', 'Monthly rental (LKR)', 'Location', 'Issued to (Employee ID)']].concat(SIMS) },
      { name: 'Suppliers', rows: [['Code', 'Name', 'Main contact', 'Phone', 'Email', 'Address', 'On-site service', 'Warranty provider', 'Turnaround (days)']].concat(SUPPLIERS) },
      { name: 'Budgets', rows: [['Budget no.', 'Name', 'Type', 'Department', 'Amount (LKR)', 'Financial year']].concat(BUDGETS.map(b => b.concat([fy]))) },
      { name: 'Test cases', rows: [['ID', 'Module', 'Function', 'Test user', 'Steps', 'Expected result', 'Result (Pass / Fail / Blocked)', 'Notes / ticket no.', 'Tested by', 'Date']].concat(TC.map(c => c.concat(['', '', '', '']))) },
    ];
    return sheets;
  }
  window.tpDownload = async function () {
    if (!hasPermission('DATA_ADMIN')) return toast('Only data administrators can make the test pack.', 'err');
    try { await saveFile('SPAR_Test_Pack_' + today() + '.xlsx', buildXlsx(buildPack()), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); toast('Test pack downloaded. Keep it safe – it holds the test passwords.'); }
    catch (e) { toast(e.message, 'err'); }
  };

  /* ------------------------------------------------------------------ load the workbook */
  const rowsOf = (sheets, name) => { const s = sheets.find(x => low(x.name) === low(name)); if (!s || !s.rows || s.rows.length < 2) return []; const h = s.rows[0].map(x => low(x)); return s.rows.slice(1).filter(r => r.some(v => String(v == null ? '' : v).trim())).map(r => { const o = {}; h.forEach((k, i) => { o[k] = r[i] == null ? '' : String(r[i]).trim(); }); return o; }); };
  const pick = (o, ...keys) => { for (const k of keys) { const v = o[low(k)]; if (v !== undefined && v !== '') return v; } return ''; };
  const dateOf = v => { const s = String(v || '').trim(); if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10); const n = Number(s); if (n > 20000 && n < 80000) { const d = new Date(Date.UTC(1899, 11, 30) + n * 864e5); return d.toISOString().slice(0, 10); } return s; };
  const empByCode = code => list('employments').find(e => low(e.employeeId) === low(code));
  function designationFor(name, depId) {
    let d = byName('designations', name); if (d) return d.id;
    let code = String(name).toUpperCase().replace(/[^A-Z ]/g, ' ').split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 6) || 'DES', c = code, n = 2;
    while (list('designations').some(x => String(x.code).toUpperCase() === c)) c = code + n++;
    d = stamp({ id: uid('DSG'), code: c, name, description: 'Created by the test pack', status: 'ACTIVE', order: (list('designations').length + 1) * 10, effFrom: today(), effTo: '', departmentId: depId || '' }, true);
    list('designations').push(d); return d.id;
  }
  window.tpLoad = async function (input) {
    const f = input.files && input.files[0]; input.value = '';
    if (!f) return;
    const log = [], warn = m => log.push('⚠ ' + m), counts = {};
    const add = k => { counts[k] = (counts[k] || 0) + 1; };
    try {
      if (!hasPermission('DATA_ADMIN')) throw new Error('Only data administrators can load the test pack.');
      const st = await fetch('api/status', { credentials: 'include' }).then(r => r.json());
      if (st.site !== 'TEST') throw new Error('The test pack can only be loaded on the TEST site.');
      const sheets = await readXlsx(await f.arrayBuffer());
      toast('Loading the test pack…');
      // suppliers
      rowsOf(sheets, 'Suppliers').forEach(r => {
        const code = pick(r, 'Code'); if (!code || list('suppliers').some(s => low(s.code) === low(code))) return;
        list('suppliers').push(stamp({ id: uid('SUP'), code: code.toUpperCase(), name: pick(r, 'Name'), description: '', status: 'ACTIVE', order: (list('suppliers').length + 1) * 10, effFrom: today(), effTo: '', contactName: pick(r, 'Main contact'), phone: pick(r, 'Phone'), email: pick(r, 'Email'), address: pick(r, 'Address'),
          supportsOnsite: /^y/i.test(pick(r, 'On-site service')), isWarrantyProvider: /^y/i.test(pick(r, 'Warranty provider')), turnaroundDays: Number(pick(r, 'Turnaround (days)')) || 0 }, true)); add('suppliers');
      });
      // employees (registerEmployee – the normal registration)
      const emps = rowsOf(sheets, 'Employees');
      emps.forEach(r => {
        const id = pick(r, 'Employee ID'); if (!id) return;
        if (empByCode(id)) return;
        try {
          const dep = byName('departments', pick(r, 'Department')), loc = byName('locations', pick(r, 'Location')), et = byName('employmentTypes', pick(r, 'Employment type')) || list('employmentTypes')[0];
          if (!dep || !loc) throw new Error('department or location not found');
          const nic = safe(() => SLNIC.parse(pick(r, 'NIC')), { ok: false }); if (!nic.ok) throw new Error('NIC not valid');
          if (list('employeeMasters').some(m => m.nicNormalized === nic.canonical)) throw new Error('NIC already registered');
          const desName = pick(r, 'Designation'), desDep = byName('departments', DEPT_OF_DESIG[desName] || '') || dep;
          const master = { fullName: pick(r, 'Full name'), nameWithInitials: pick(r, 'Name with initials') || pick(r, 'Full name'), nicOriginal: nic.display, idType: 'NIC', nicFormat: nic.format, dateOfBirth: nic.dob, gender: nic.gender, mobile: pick(r, 'Personal mobile number').replace(/\s/g, ''), personalEmail: low(pick(r, 'Personal email address')) };
          const emp = { employeeId: id.toUpperCase(), employmentTypeId: et.id, joinedDate: dateOf(pick(r, 'Joined date')) || today(), departmentId: dep.id, designationId: designationFor(desName, desDep.id), locationId: loc.id, reportingManagerId: '', officeMobile: pick(r, 'Office mobile number').replace(/\s/g, ''), officeEmail: low(pick(r, 'Office email address')) };
          registerEmployee(master, emp, {}); add('employees');
        } catch (e) { warn(`Employee ${id}: ${e.message}`); }
      });
      emps.forEach(r => { const e = empByCode(pick(r, 'Employee ID')), m = empByCode(pick(r, 'Reports to (Employee ID)')); if (e && m && !e.reportingManagerId) { e.reportingManagerId = m.id; stamp(e); } });
      // approvers: approval positions and department heads follow designations (People)
      rowsOf(sheets, 'Approvers').forEach(r => {
        const type = low(pick(r, 'Type')), key = pick(r, 'Position code / department'), des = byName('designations', pick(r, 'Designation')); if (!des) return warn(`Approvers: designation “${pick(r, 'Designation')}” not found`);
        if (type.startsWith('position')) { const p = list('approvalPositions').find(x => low(x.code) === low(key)); if (!p) return warn(`Approvers: position ${key} not found`); if (!(p.designationIds || []).includes(des.id)) { p.designationIds = (p.designationIds || []).concat([des.id]); stamp(p); add('approval positions'); } }
        else { const d = byName('departments', key); if (d && !d.headDesignationId) { d.headDesignationId = des.id; stamp(d); add('department heads'); } }
      });
      // assets and SIM cards, with issue to employees
      const issue = (item, code, catId) => { const er = empByCode(code); if (!code) return; if (!er) return warn(`${item.tag}: employee ${code} not found`);
        list('assignments').push(stamp({ id: uid('ASG'), itemId: item.id, categoryId: catId, employmentId: er.id, issuedDate: today(), issuedBy: CU.id, expectedReturn: '', state: 'ISSUED', returnDue: false, returnedDate: '', returnConditionId: '', returnRemarks: '', receivedBy: '' }, true));
        item.itemStatusId = 'IST-ASSIGNED'; item.lifecycleStageId = 'ALS-IN_USE'; };
      rowsOf(sheets, 'Assets').forEach(r => {
        const tag = pick(r, 'Asset tag'); if (!tag || list('items').some(i => low(i.tag) === low(tag))) return;
        const ty = byName('assetTypes', pick(r, 'Asset type')), loc = byName('locations', pick(r, 'Location')), dep = byName('departments', pick(r, 'Department'));
        if (!ty || !loc) return warn(`Asset ${tag}: type or location not found`);
        const cost = Number(String(pick(r, 'Cost (LKR)')).replace(/,/g, '')) || 0, pd = dateOf(pick(r, 'Purchase date')), we = dateOf(pick(r, 'Warranty end'));
        const it = stamp({ id: uid('ITM'), categoryId: 'CAT-ASSET', typeId: ty.id, tag: tag.toUpperCase(), name: pick(r, 'Name'), locationId: loc.id, itemStatusId: 'IST-IN_STOCK', notes: 'Test pack', makeModel: pick(r, 'Model'), serialNo: pick(r, 'Serial number'), purchaseDate: pd, value: cost,
          lifecycleStageId: 'ALS-IN_STOCK', owningLocationId: loc.id, owningDepartmentId: dep ? dep.id : '', manufacturer: pick(r, 'Brand'), brand: pick(r, 'Brand'), model: pick(r, 'Model'), assetModelId: '', partNumber: '', specification: '', company: DB.settings.orgName || 'SPAR Sri Lanka', assetOwner: '', costCentre: '',
          supplierId: '', purchaseOrder: '', invoiceNumber: '', receivedDate: pd, acquisitionCost: cost, currency: 'LKR', warrantyStart: pd, warrantyEnd: we, warrantyType: '', warrantyProviderId: '', serviceContractId: '', criticalityId: 'CRT-MED', businessService: '', dataClassificationId: 'DCL-INTERNAL',
          condition: 'Good', usefulLifeMonths: 48, replacementDueDate: '', disposalDate: '', disposalMethodId: '', disposalReference: '', custodyHolder: '', depreciationRef: '', version: 1, assetClass: 'Fixed' }, true);
        list('items').push(it); issue(it, pick(r, 'Issued to (Employee ID)'), 'CAT-ASSET'); add('assets');
      });
      rowsOf(sheets, 'SIM cards').forEach(r => {
        const tag = pick(r, 'SIM tag'), no = pick(r, 'Mobile number'); if (!tag || list('items').some(i => low(i.tag) === low(tag) || (no && String(i.msisdn || '').replace(/\D/g, '') === no.replace(/\D/g, '')))) return;
        const loc = byName('locations', pick(r, 'Location')), prov = byName('simProviders', pick(r, 'Provider')), ty = list('simConnectionTypes').find(x => low(x.code) === low(pick(r, 'Connection type'))) || list('simConnectionTypes')[0];
        if (!loc) return warn(`SIM ${tag}: location not found`);
        const it = stamp({ id: uid('ITM'), categoryId: 'CAT-SIM', typeId: ty ? ty.id : '', tag: tag.toUpperCase(), name: 'Corporate SIM', locationId: loc.id, itemStatusId: 'IST-IN_STOCK', notes: 'Test pack', msisdn: no, provider: prov ? prov.name : pick(r, 'Provider'), providerId: prov ? prov.id : '',
          iccid: '8994' + Date.now().toString().slice(-9) + Math.floor(Math.random() * 10), plan: pick(r, 'Plan'), packageId: '', monthlyRental: Number(pick(r, 'Monthly rental (LKR)')) || 0, activationDate: today(), disconnectDate: '', lifecycleStageId: 'ALS-IN_STOCK', owningLocationId: loc.id, owningDepartmentId: '',
          company: DB.settings.orgName || 'SPAR Sri Lanka', currency: 'LKR', criticalityId: 'CRT-MED', dataClassificationId: 'DCL-INTERNAL', condition: 'Good', usefulLifeMonths: 48, version: 1, dataNumber: '', linkedSimId: '', deviceSerial: '' }, true);
        list('items').push(it); issue(it, pick(r, 'Issued to (Employee ID)'), 'CAT-SIM'); add('SIM cards');
      });
      // budgets (active, for this financial year)
      rowsOf(sheets, 'Budgets').forEach(r => {
        const no = pick(r, 'Budget no.'); if (!no || list('budgets').some(b => low(b.budgetNo) === low(no))) return;
        const dep = byName('departments', pick(r, 'Department')); if (!dep) return warn(`Budget ${no}: department not found`);
        const amt = Number(String(pick(r, 'Amount (LKR)')).replace(/,/g, '')) || 0, fy = Number(pick(r, 'Financial year')) || safe(() => window.SPAR_BUDGET.currentFy(), new Date().getFullYear());
        list('budgets').push(stamp({ id: uid('BUD'), budgetNo: no.toUpperCase(), status: 'ACTIVE', version: 1, history: [{ at: nowIso(), by: CU.id, action: 'Created by the test pack', comment: '', changes: [] }], name: pick(r, 'Name'), type: pick(r, 'Type') || 'ANNUAL_DEPT', fiscalYear: fy,
          departmentId: dep.id, costCentreId: '', categoryIds: [], amount: amt, months: Array.from({ length: 12 }, () => Math.round(amt / 12 * 100) / 100), thresholdPct: 80, overrunPolicy: 'HIGHER_APPROVAL', notes: 'Test pack', revisionReason: '' }, true)); add('budgets');
      });
      commit('Test data created – now the user accounts…');
      // user accounts (like Access › User accounts) and their passwords (hashed by the server)
      const pwd = [];
      rowsOf(sheets, 'Test users').forEach(r => {
        const code = pick(r, 'User name').toUpperCase(), pass = pick(r, 'Password'); if (!code) return;
        try {
          if (!/^(TST|V-TST)/.test(code)) throw new Error('only test accounts (TST… / V-TST…) can be made by the test pack');
          let u = list('users').find(x => String(x.code).toUpperCase() === code);
          if (!u) {
            const roleIds = String(pick(r, 'Roles')).split(/[,;]/).map(x => x.trim()).filter(Boolean).map(x => (list('systemRoles').find(ro => low(ro.code) === low(x) || low(ro.name) === low(x)) || {}).id).filter(Boolean);
            if (!roleIds.length) throw new Error('role not found');
            if (code.startsWith('V-')) {
              const s = list('suppliers').find(x => 'V-' + String(x.code).toUpperCase() === code); if (!s) throw new Error('supplier not found');
              u = stamp({ id: uid('U'), code, name: pick(r, 'Name') || s.name, employeeMasterId: '', supplierId: s.id, accountType: 'VENDOR', status: 'ACTIVE' }, true); list('users').push(u); writeAccess(u, roleIds);
            } else {
              const er = empByCode(code); if (!er) throw new Error('employee not found');
              u = stamp({ id: uid('U'), code, name: safe(() => empName(er), pick(r, 'Name')), employeeMasterId: er.employeeMasterId, supplierId: '', accountType: 'STAFF', status: 'ACTIVE' }, true); list('users').push(u);
              const sc = String(pick(r, 'Scope')).trim(), m = /^(REGION|LOCATION)\s*:\s*(.+)$/i.exec(sc);
              const scope = /^ALL$/i.test(sc) ? { type: 'ALL' } : m ? (m[1].toUpperCase() === 'REGION' ? { type: 'REGION', regionIds: m[2].split(/[,;]/).map(x => (byName('regions', x) || {}).id).filter(Boolean) } : { type: 'LOCATION', locationIds: m[2].split(/[,;]/).map(x => (byName('locations', x) || {}).id).filter(Boolean) }) : { type: 'ALL' };
              writeAccess(u, roleIds, scope, er);
            }
            Object.assign(u, { passwordHash: '(held by server)', passwordSetDate: nowIso(), mustChangePassword: false });
            AuditService.log('USER_CREATED', 'User', u.id, `${u.code} ${u.name} – test pack account`); add('user accounts');
          }
          if (pass) pwd.push([u, pass]);
        } catch (e) { warn(`User ${code}: ${e.message}`); }
      });
      // technicians: the IT technician in two IT support groups, the maintenance manager and technician in the maintenance groups
      // (technician assignments – the same as Administration › User permissions › support groups; no issue types = all types)
      safe(() => {
        const grp = d => list('supportGroups').filter(g => g.status === 'ACTIVE' && g.division === d);
        const it = grp('IT'), pick = it.filter(g => ['SD', 'HW'].includes(g.code));
        const TECH = { TST011: (pick.length ? pick : it.slice(0, 2)), TST022: grp('FM'), TST023: grp('FM') };
        Object.entries(TECH).forEach(([code, gs]) => {
          const u = list('users').find(x => x.code === code); if (!u) return;
          gs.forEach(g => {
            if (list('technicianAssignments').some(x => x.userId === u.id && x.supportGroupId === g.id && x.status === 'ACTIVE')) return;
            list('technicianAssignments').push(stamp({ id: uid('TAS'), userId: u.id, supportGroupId: g.id, status: 'ACTIVE', issueTypeIds: [] }, true)); add('technician assignments');
          });
        });
      });
      commit('User accounts created – setting the passwords…');
      for (const [u, pass] of pwd) {
        try { await setUserPassword(u.id, pass, false); add('passwords set'); } catch (e) { warn(`Password for ${u.code}: ${e.message}`); }
      }
      audit('TEST_PACK_LOADED', 'System', 'testpack', Object.entries(counts).map(([k, v]) => v + ' ' + k).join(', ') || 'nothing new');
      commit('Test pack loaded.');
      openModal('Test pack loaded', `<p style="margin-top:0">${Object.keys(counts).length ? Object.entries(counts).map(([k, v]) => `<b>${v}</b> ${esc(k)}`).join(' · ') : 'Nothing new – everything in the file already exists.'}</p>
        ${log.length ? `<div class="alert warn" style="max-height:220px;overflow:auto">${log.map(esc).join('<br>')}</div>` : '<div class="alert ok">No problems.</div>'}<p class="small muted">Sign in with the accounts in the “Test users” sheet and follow the “Test cases” sheet.</p>`, [{ label: 'Close' }]);
    } catch (e) { toast(e.message, 'err'); console.error(e); }
  };

  window.SPAR_TESTPACK = { buildPack, cases: TC, people: PEOPLE };

  /* ------------------------------------------------------------------ Data administration panel */
  const base = VIEWS.dataadmin;
  VIEWS.dataadmin = function () {
    const html = base.apply(this, arguments);
    if (!hasPermission('DATA_ADMIN')) return html;
    const live = !(document.getElementById('testSiteBar') || document.title.startsWith('[TEST]'));
    return html + `<div class="panel"><h3>Test pack</h3><div class="pb">${live ? '<div class="alert info" style="margin-top:0"><b>Live site.</b> The test pack is available on the test site only.</div>' : `
      <p style="margin-top:0">One Excel file to check the whole system: <b>test user accounts with passwords</b> for every role, sample employees, approvers, assets, SIM cards, suppliers and budgets, and <b>${TC.length} test cases</b> with a result column.</p>
      <ol class="small" style="margin:0 0 10px;padding-left:18px"><li>Download the test pack (new passwords each time) – change anything you like in Excel.</li><li>Load the same file here: what is missing is created and the test accounts get the passwords in the file.</li><li>Give the file to the testers. Fictional data only.</li></ol>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn pri" onclick="tpDownload()">${ic('download')}Download test pack</button>
      <label class="btn">${ic('upload')}Load test pack<input type="file" accept=".xlsx" style="display:none" onchange="tpLoad(this)"></label></div>`}</div></div>`;
  };
})();
