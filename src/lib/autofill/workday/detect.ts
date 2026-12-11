const WORKDAY_HOST = /\.myworkday(jobs)?\.com$/;

// A Workday apply flow: a Workday host, or a page holding Workday's apply flow container
export function isWorkday(doc: Document): boolean {
  const host = doc.location?.hostname ?? '';
  return WORKDAY_HOST.test(host) || doc.querySelector('[data-automation-id="applyFlowPage"]') !== null;
}
