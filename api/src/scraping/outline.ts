// Scraper code (run in the worker's sandbox like any scraper: `$` is Cheerio on the rendered
// page, `result` is returned) that describes a page's structure for the assistant: repeated
// blocks with a sample (candidates for item lists), headings, structured data, meta tags.
export const OUTLINE_CODE = String.raw`
var jsonLd = [];
$('script[type="application/ld+json"]').each(function (_, el) { jsonLd.push($(el).text().replace(/\s+/g, ' ').trim().slice(0, 1500)); });
$('script, style, noscript, svg, iframe, link, meta[http-equiv]').remove();
var groups = {};
$('body *').each(function (_, el) {
  var classes = ($(el).attr('class') || '').trim().split(/\s+/).filter(function (c) { return c && c.length < 40; }).slice(0, 3);
  if (!classes.length) return;
  var key = el.tagName.toLowerCase() + '.' + classes.join('.');
  var group = groups[key] || (groups[key] = { count: 0, sample: '', link: '', image: false, price: '' });
  group.count++;
  var text = $(el).text().replace(/\s+/g, ' ').trim();
  if (!group.sample && text) group.sample = text.slice(0, 140);
  if (!group.link) group.link = $(el).find('a[href]').first().attr('href') || ($(el).is('a') ? $(el).attr('href') || '' : '');
  if ($(el).find('img').length || $(el).is('img')) group.image = true;
  var price = text.match(/(€|\$|£)\s?\d[\d\s.,]*\d|\d[\d\s.,]*\s?(€|EUR|\$|£)/);
  if (!group.price && price) group.price = price[0];
});
var repeated = Object.keys(groups).map(function (key) { var g = groups[key]; return { selector: key, count: g.count, sample: g.sample, link: g.link.slice(0, 120), image: g.image, price: g.price }; })
  .filter(function (g) { return g.count >= 3 && g.sample; })
  .sort(function (a, b) { return (b.image + !!b.link + !!b.price) - (a.image + !!a.link + !!a.price) || b.count - a.count; })
  .slice(0, 40);
result = {
  title: $('title').text().trim(),
  meta: { description: $('meta[name="description"]').attr('content') || '', ogTitle: $('meta[property="og:title"]').attr('content') || '', ogPrice: $('meta[property="product:price:amount"]').attr('content') || '' },
  headings: $('h1, h2, h3').slice(0, 25).map(function (_, el) { return el.tagName.toLowerCase() + ' ' + $(el).text().replace(/\s+/g, ' ').trim().slice(0, 100); }).get(),
  repeated: repeated,
  jsonLd: jsonLd.slice(0, 3),
  bodyExcerpt: ($('main').html() || $('body').html() || '').replace(/\s+/g, ' ').slice(0, 5000)
};
`;
