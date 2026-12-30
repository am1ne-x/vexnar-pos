/*
 * إعدادات صفحة Vexnar
 * orderEndpoint: مسار دالة Cloudflare Pages Function التي تستقبل الطلبات وتحفظها في D1،
 *                ثم تنقلها المزامنة تلقائيًا إلى Google Sheets.
 * metaPixelId: معرّف Meta Pixel لتتبع PageView وLead.
 */
window.VEXNAR_CONFIG = {
  orderEndpoint: "/api/order",
  metaPixelId: "1568977221735281"
};
