/**
 * Business switches. Change a value and push to turn a feature on or off.
 *
 * RETAIL_SALES: selling to walk-in buyers (no customer account, paid in full). Off for now: the
 * New sale form only sells to shop customers and the Sales list has no Shop / Retail tabs. Retail
 * sales already saved still show, print and can be returned as before.
 */
export const RETAIL_SALES = false;

/**
 * PARTNERS_PAGE: Partners & Profit (profit split by share %, capital and withdrawals). Off: the
 * partners work this out themselves. Hidden from the sidebar, dashboard and reports. Investment is
 * recorded on the Investment & Money page instead.
 */
export const PARTNERS_PAGE = false;
