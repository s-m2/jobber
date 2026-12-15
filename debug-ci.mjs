import fetch from 'node-fetch';

async function main() {
  // Create tab
  const createResp = await fetch('http://localhost:9377/tabs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userId: 'ci-debug',
      sessionKey: 'ci-debug-session',
      url: 'https://github.com/s-m2/jobber/actions/runs/48150497319/job/147776015614'
    })
  });
  
  const createData = await createResp.json();
  console.log('Create tab response:', JSON.stringify(createData, null, 2));
  
  const tabId = createData.tabId;
  
  // Wait for page to load
  await new Promise(r => setTimeout(r, 5000));
  
  // Get snapshot
  const snapshotResp = await fetch(`http://localhost:9377/tabs/${tabId}/snapshot?userId=ci-debug`);
  const snapshot = await snapshotResp.json();
  console.log('\n=== SNAPSHOT ===');
  console.log(JSON.stringify(snapshot, null, 2).substring(0, 5000));
  
  // Extract error details
  const extractResp = await fetch(`http://localhost:9377/tabs/${tabId}/extract`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userId: 'ci-debug',
      schema: {
        type: 'object',
        properties: {
          title: { type: 'string', 'x-ref': 'e1' },
          content: { type: 'string', 'x-ref': 'e2' }
        }
      }
    })
  });
  
  const extractData = await extractResp.json();
  console.log('\n=== EXTRACT RESULT ===');
  console.log(JSON.stringify(extractData, null, 2).substring(0, 3000));
  
  // Close tab
  await fetch(`http://localhost:9377/tabs/${tabId}?userId=ci-debug`, { method: 'DELETE' });
}

main().catch(e => console.error('Error:', e));