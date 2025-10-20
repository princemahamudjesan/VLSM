/* VLSM IP Calculation Tool - script.js
   Pure client-side JavaScript. No external libraries required.
   - Save as script.js and include in index.html
   - Clear comments for learning purposes
*/

/* ------------------ Utility functions: IP math ------------------ */

/**
 * Convert dotted IPv4 string to 32-bit unsigned integer.
 * Throws error if IP invalid.
 */
function ipToInt(ip) {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) throw new Error('Invalid IP format');
  const nums = parts.map(p => {
    const n = Number(p);
    if (!Number.isInteger(n) || n < 0 || n > 255) throw new Error('Invalid IP octet');
    return n;
  });
  return ((nums[0] << 24) >>> 0) + (nums[1] << 16) + (nums[2] << 8) + nums[3];
}

/**
 * Convert 32-bit unsigned integer to dotted IPv4 string.
 */
function intToIp(int) {
  int = int >>> 0;
  return [
    (int >>> 24) & 0xFF,
    (int >>> 16) & 0xFF,
    (int >>> 8) & 0xFF,
    int & 0xFF
  ].join('.');
}

/**
 * Get dotted mask string from prefix length (0-32).
 */
function maskFromPrefix(prefix) {
  if (prefix < 0 || prefix > 32) throw new Error('Invalid prefix');
  const maskInt = prefix === 0 ? 0 : (~((1 << (32 - prefix)) - 1)) >>> 0;
  return intToIp(maskInt);
}

/**
 * Smallest number of host bits so that 2^bits >= required
 */
function smallestHostBits(required) {
  let bits = 0;
  while ((1 << bits) < required) bits++;
  return bits;
}

/* ------------------ DOM references ------------------ */
const departmentsContainer = document.getElementById('departmentsContainer');
const addRowBtn = document.getElementById('addRowBtn');
const generateBtn = document.getElementById('generateBtn');
const resultsSection = document.getElementById('resultsSection');
const resultBody = document.getElementById('resultBody');
const detailsSection = document.getElementById('detailsSection');
const detailsContainer = document.getElementById('detailsContainer');
const toggleDetailsBtn = document.getElementById('toggleDetails');
const downloadBtn = document.getElementById('downloadBtn');
const baseIpInput = document.getElementById('baseIp');

/* ------------------ UI helpers ------------------ */

/**
 * Create department row (name, count, remove)
 */
function createRow(name = '', count = '') {
  const row = document.createElement('div');
  row.className = 'dept-row';

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.placeholder = 'Department Name';
  nameInput.value = name;

  const countInput = document.createElement('input');
  countInput.type = 'number';
  countInput.min = '1';
  countInput.placeholder = 'PC/IP Count';
  countInput.value = count;

  const removeBtn = document.createElement('button');
  removeBtn.className = 'btn small';
  removeBtn.textContent = '–';
  removeBtn.title = 'Remove row';
  removeBtn.onclick = () => row.remove();

  row.appendChild(nameInput);
  row.appendChild(countInput);
  row.appendChild(removeBtn);

  departmentsContainer.appendChild(row);
}

/* Initialize with example rows per your sample */
const defaultRows = [
  ['Telesales', '60'],
  ['Operation', '12'],
  ['Mapping', '9'],
  ['Customer Service', '13'],
  ['HR/Admin', '7']
];
defaultRows.forEach(r => createRow(r[0], r[1]));

/* Add new row on button click */
addRowBtn.addEventListener('click', () => createRow('', ''));

/* ------------------ VLSM Allocation Logic ------------------ */

/**
 * allocateSubnets
 * - baseIpStr: base IP string (e.g. 192.168.10.10)
 * - departments: array of {name, count}
 *
 * Returns: { startNetwork: 'x.x.x.x', allocations: [...] }
 *
 * Key behavior:
 * - Start allocation from the /24 network that contains the base IP (matching sample)
 * - Sort departments by descending required host count
 * - For each department:
 *    * requiredHostsIncludingNB = count + 2 (network + broadcast)
 *    * hostBits = smallestHostBits(requiredHostsIncludingNB)
 *    * prefix = 32 - hostBits
 *    * blockSize = 2^hostBits
 *    * network = next aligned block boundary >= pointer
 *    * broadcast = network + blockSize -1
 *    * first = network +1 ; last = broadcast -1
 *    * pointer = broadcast + 1
 *
 * This ensures subnets don't overlap and start immediately after the prior broadcast.
 */
function allocateSubnets(baseIpStr, departments) {
  // Validate base IP
  let baseInt;
  try {
    baseInt = ipToInt(baseIpStr);
  } catch (e) {
    throw new Error('Invalid Base IP. Use dotted IPv4 (e.g. 192.168.10.10)');
  }

  // We'll start from /24 network containing base IP (matching your example).
  const startPrefix = 24;
  const startMask = startPrefix === 0 ? 0 : (~((1 << (32 - startPrefix)) - 1)) >>> 0;
  const startNetwork = baseInt & startMask;
  let pointer = startNetwork; // pointer is the next available address (int)

  // Sort departments descending by requested hosts (largest first)
  const sorted = departments.slice().sort((a, b) => b.count - a.count);

  const allocations = [];

  for (const dept of sorted) {
    const name = dept.name || 'Unnamed';
    const count = Number(dept.count);
    if (!Number.isInteger(count) || count <= 0) {
      throw new Error(`Invalid PC/IP count for "${name}". Must be a positive integer.`);
    }

    // Required addresses in the block = usable hosts + network + broadcast
    const requiredIncludingNB = count + 2;
    const hostBits = smallestHostBits(requiredIncludingNB);      // number of host bits
    const prefix = 32 - hostBits;
    const blockSize = Math.pow(2, hostBits);

    // Align pointer to block boundary for this prefix (next multiple of blockSize)
    const network = Math.ceil(pointer / blockSize) * blockSize;
    const broadcast = network + blockSize - 1;
    const firstHost = network + 1;
    const lastHost = broadcast - 1;

    allocations.push({
      department: name,
      requiredHosts: count,
      prefix,
      subnetMask: maskFromPrefix(prefix),
      networkIp: intToIp(network),
      firstIp: intToIp(firstHost),
      lastIp: intToIp(lastHost),
      broadcastIp: intToIp(broadcast),
      networkInt: network,
      broadcastInt: broadcast,
      hostBits,
      blockSize
    });

    // Move pointer to next available address after this broadcast
    pointer = broadcast + 1;
  }

  return { startNetwork: intToIp(startNetwork), allocations };
}

/* ------------------ UI: Generate, Display, Details, Download ------------------ */

/* Build department list from UI */
function readDepartmentsFromUI() {
  const rows = Array.from(departmentsContainer.children);
  const arr = rows.map(row => {
    const inputs = row.getElementsByTagName('input');
    const name = inputs[0].value.trim() || 'Unnamed';
    const count = Number(inputs[1].value);
    return { name, count };
  });
  return arr;
}

/* Populate results table and details */
function showResults(result) {
  // Show results section
  resultsSection.classList.remove('hidden');

  // Fill table body
  resultBody.innerHTML = '';
  for (const a of result.allocations) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(a.department)}</td>
      <td>${a.subnetMask}</td>
      <td>${a.networkIp}</td>
      <td>${a.firstIp}</td>
      <td>${a.lastIp}</td>
      <td>${a.broadcastIp}</td>
    `;
    resultBody.appendChild(tr);
  }

  // Fill details (hidden by default)
  detailsContainer.innerHTML = '';
  for (const a of result.allocations) {
    const card = document.createElement('div');
    card.className = 'detail-card';
    card.innerHTML = `
      <div style="font-weight:700; margin-bottom:6px">${escapeHtml(a.department)} — /${a.prefix} (hosts: ${a.requiredHosts})</div>
      <div style="font-size:13px; color:#123;">
        <div><strong>Network IP:</strong> ${a.networkIp} <small>(${ipToBinary(a.networkIp)})</small></div>
        <div><strong>Mask:</strong> ${a.subnetMask} (/ ${a.prefix}) <small>(${ipToBinary(a.subnetMask)})</small></div>
        <div><strong>Host bits:</strong> ${a.hostBits} — block size ${a.blockSize} addresses</div>
        <div><strong>First usable:</strong> ${a.firstIp} &nbsp; <strong>Last usable:</strong> ${a.lastIp}</div>
        <div><strong>Broadcast:</strong> ${a.broadcastIp}</div>
      </div>
      <div style="margin-top:8px; font-size:12px; color:#536170">
        Example: requiredHosts = ${a.requiredHosts + 2 - 2} (usable ${a.requiredHosts}) → smallest host bits = ${a.hostBits} → prefix ${a.prefix}. Block aligned to ${a.networkIp} (broadcast ${a.broadcastIp}).
      </div>
    `;
    detailsContainer.appendChild(card);
  }

  // Save CSV for download
  window.latestCsv = buildCsv(result.allocations);
}

/* Convert dotted IP to binary representation string grouped by octets */
function ipToBinary(ipStr) {
  return ipStr.split('.')
    .map(o => Number(o).toString(2).padStart(8, '0'))
    .join('.');
}

/* Escape HTML (small utility) */
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
}

/* Build CSV string for download */
function buildCsv(allocations) {
  const header = ['Department','Subnet Mask','Network IP','1st Valid IP','Last Valid IP','Broadcast IP'];
  const rows = allocations.map(a => [a.department, a.subnetMask, a.networkIp, a.firstIp, a.lastIp, a.broadcastIp]);
  const lines = [header, ...rows].map(r => r.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','));
  return lines.join('\n');
}

/* Download CSV when clicked */
downloadBtn.addEventListener('click', () => {
  if (!window.latestCsv) {
    alert('No calculation available. Click "Generate Subnet Table" first.');
    return;
  }
  const blob = new Blob([window.latestCsv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'vlsm_subnets.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
});

/* Toggle details display */
toggleDetailsBtn.addEventListener('click', () => {
  if (detailsSection.classList.contains('hidden')) {
    detailsSection.classList.remove('hidden');
    toggleDetailsBtn.textContent = 'Hide Calculation Details';
  } else {
    detailsSection.classList.add('hidden');
    toggleDetailsBtn.textContent = 'Show Calculation Details';
  }
});

/* Generate button click handler */
generateBtn.addEventListener('click', () => {
  const departments = readDepartmentsFromUI();
  if (!departments.length) { alert('Add at least one department'); return; }

  try {
    const result = allocateSubnets(baseIpInput.value.trim(), departments);
    showResults(result);
  } catch (err) {
    alert(err.message || 'Error during calculation');
  }
});

/* ------------------ End of script ------------------ */
