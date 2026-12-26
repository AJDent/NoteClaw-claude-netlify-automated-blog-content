const GHL_API_KEY = process.env.GHL_API_KEY;
const GHL_LOCATION_ID = process.env.GHL_LOCATION_ID;
const GHL_BASE = 'https://services.leadconnectorhq.com';
const GHL_HEADERS = { 'Authorization': `Bearer ${GHL_API_KEY}`, 'Version': '2021-07-28', 'Content-Type': 'application/json' };
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const FIELD_IDS = {
  contact_type:       'jB52kzxVk10zf09kUyX9',
  lead_temperature:   'xszwORAnf61TW0jGglcn',
  contact_source:     'wYiZOaLTxrerDcdlMmwJ',
  deal_notes:         'DA2MGqSCIFWzl83Dzpxq',
  buy_box_details:    '2aEsqFqKcO9mCcReYnXb',
  investing_with:     'XTxJdQMa4TmqBO4bngvv',
  investment_range:   'MZFeCmH9CESDS1NqJZX3',
  note_type_interest: 'BReVlQeBPBGyIemAYyD8',
  lien_position:      'WmIwBeFqDCtgVVIk49Qb',
  target_state:       '5AtOBCG5D48tPMPVqDAV',
  decision_speed:     'lGuYsUdaLx1gSV4Rsxwl',
  max_ltv:            'loRbnFa67biv3fxegt4i',
  numbers_link:       'uKqvJ8w1qEbDaUVw9KJc'
};

const INVESTING_WITH_MAP = {
  'sdira':           'Self-Directed IRA (SDIRA)',
  'traditional_ira': 'Traditional IRA',
  'roth_ira':        'Roth IRA',
  '401k':            '401(k) / Solo 401(k)',
  'solo_401k':       '401(k) / Solo 401(k)',
  'cash':            'Cash / Savings',
  'entity':          'LLC / Business Entity',
  'business_capital':'LLC / Business Entity',
  'not_sure':        'Not sure yet'
};
const INVESTMENT_RANGE_MAP = {
  'under_25k':  'Under $25,000', '25k_50k': '$25,000 - $50,000', '50k_100k': '$50,000 - $100,000',
  '100k_250k':  '$100,000 - $250,000', '250k_plus': '$250,000+'
};
const LIEN_MAP = { 'senior_1st': '1st', 'junior_2nd': '2nd', 'unsecured': 'Other' };
const DECISION_SPEED_MAP = { '24_48_hours': '24-48 hours', 'within_a_week': 'Within a week', 'flexible': 'Flexible' };
const MAX_LTV_MAP = { 'under_50':'Under 50%', '50_65':'50-65%', '65_75':'65-75%', '75_85':'75-85%', '85_plus':'85%+', 'no_preference':'No Preference' };
const BUYBOX_INVESTMENT_MAP = {
  'under_5k':'< $5,000', '5k_10k':'$5,000 - $10,000', '10k_25k':'$10,000 - $25,000', '25k_50k':'$25,000 - $50,000',
  '50k_100k':'$50,000 - $100,000', '100k_250k':'$100,000 - $250,000', '250k_500k':'$250,000 - $500,000', 'over_500k':'> $500,000'
};
const BLOG_INVESTOR_TYPE_MAP = {
  'Self-Directed IRA Holder':'Self-Directed IRA (SDIRA)', '401(k) / Solo 401(k) Holder':'401(k) / Solo 401(k)',
  'Private Capital / Cash Investor':'Cash / Savings', 'Just Learning About Note Investing':'Not sure yet'
};
const BLOG_AVATAR_TAG = {
  'Self-Directed IRA Holder':'avatar-sdira', '401(k) / Solo 401(k) Holder':'avatar-401k',
  'Private Capital / Cash Investor':'avatar-private', 'Just Learning About Note Investing':'avatar-learning'
};
const LANDING_INVESTING_WITH = { 'sdira':'Self-Directed IRA (SDIRA)', '401k':'401(k) / Solo 401(k)', 'private':'Cash / Savings' };
// Landing page -> avatar tag, so an opt-in enrolls in the matching GHL delivery workflow.
// Confirmed 2026-12-26: "Deliver SDIRA Guide" fires on avatar-sdira; "Deliver Passive 7 Ways" on avatar-private.
const LANDING_AVATAR_TAG = { 'sdira':'avatar-sdira', '401k':'avatar-401k', 'private':'avatar-private' };

// Homepage lane (selector/calculator) -> canonical lane tag
const LANE_TAG = { retiree:'lane-retiree', income:'lane-income', operator:'lane-operator' };
// Pitch-video behaviour -> tag (gate / completed / declined only)
const VIDEO_TAG = { gate:'pitch-video-gate-280', completed:'pitch-video-completed', declined:'declined-pitch-video' };

// ---- helpers ----
function laneTags(data){ return (data.lane && LANE_TAG[data.lane]) ? [LANE_TAG[data.lane]] : []; }
function splitName(full){ const parts = String(full||'').trim().split(/\s+/).filter(Boolean); return { first: parts.shift()||'', last: parts.join(' ')||'' }; }
function utmNote(data){
  const p = [];
  ['utm_source','utm_medium','utm_campaign','utm_term','utm_content'].forEach(k => { if (data[k]) p.push(k.replace('utm_','') + '=' + String(data[k]).slice(0,80)); });
  if (data.referrer) p.push('ref=' + String(data.referrer).slice(0,160));
  return p.length ? 'Source: ' + p.join(' · ') : '';
}
function baseFields(contactType, temp, source){
  return [
    { id: FIELD_IDS.contact_type,     field_value: contactType },
    { id: FIELD_IDS.lead_temperature, field_value: temp },
    { id: FIELD_IDS.contact_source,   field_value: source }
  ];
}
// Best-effort Discord ping for HOT leads -> #new-lead channel. No-op if the webhook env var is
// unset. Never throws (a Discord hiccup must not fail the form submit).
async function notifyDiscord(id, payload, tags){
  const url = process.env.DISCORD_WEBHOOK_NEW_LEAD;
  if (!url) return;
  const cf = (fid) => { const f = (payload.customFields || []).find(x => x.id === fid); return f && f.field_value; };
  const name  = [payload.firstName, payload.lastName].filter(Boolean).join(' ') || '(no name given)';
  const lane  = (tags || []).find(t => t.startsWith('lane-'));
  const src   = cf(FIELD_IDS.contact_source) || payload.source || 'Website';
  const iw    = cf(FIELD_IDS.investing_with);
  const range = cf(FIELD_IDS.investment_range);
  const notes = cf(FIELD_IDS.deal_notes) || cf(FIELD_IDS.buy_box_details);
  const behav = (tags || []).filter(t => !t.startsWith('lane-') && !['hot','warm','cold'].includes(t));
  const link  = id ? `https://app.gohighlevel.com/v2/location/${GHL_LOCATION_ID}/contacts/detail/${id}` : '';
  const fields = [
    { name: 'Email', value: payload.email || '—', inline: true },
    { name: 'Phone', value: payload.phone || '—', inline: true },
    { name: 'Source', value: src, inline: true }
  ];
  if (lane)  fields.push({ name: 'Lane', value: lane.replace('lane-', ''), inline: true });
  if (iw)    fields.push({ name: 'Investing with', value: iw, inline: true });
  if (range) fields.push({ name: 'Range', value: range, inline: true });
  if (behav.length) fields.push({ name: 'Did', value: behav.join(', ') });
  if (notes) fields.push({ name: 'Notes', value: String(notes).slice(0, 1000) });
  const embed = {
    title: `🔥 New HOT lead — ${name}`,
    color: 0xE85D5D,
    description: link ? `[Open in GHL →](${link})` : undefined,
    fields,
    timestamp: new Date().toISOString(),
    footer: { text: 'Take Notes Capital' }
  };
  try {
    await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'TNC Lead Alert', embeds: [embed] }) });
  } catch (e) {}
}

// Upsert by email (merges fields into the existing contact), THEN add tags via the dedicated
// endpoint so tags ACCUMULATE. GHL's upsert overwrites a tags[] in the payload, so tags never
// go in the upsert body -- they are added separately and additively.
async function submit(payload, tags, data){
  // SMS/calls consent capture (TCPA proof-of-consent). On an affirmative opt-in, add a filterable
  // tag so workflows gate SMS to consented contacts only, plus a server-stamped audit note
  // (when / where / client IP) on the contact. Absence of the tag already means "do not text", so
  // only YES is recorded: a decline leaves no tag and no note.
  // Bind consent to a real phone number (>= 10 digits). This also structurally excludes the
  // email-only forms (newsletter / calculator / blog / video collect no phone), so a stray or
  // forged sms_consent can never stamp the tag onto an existing contact matched by email.
  const consentPhone = String(payload.phone || data.phone || '').replace(/\D/g, '');
  if (data && data.sms_consent === 'yes' && consentPhone.length >= 10) {
    tags = Array.from(new Set([...(tags || []), 'sms-consent-yes']));
    const via = data._src || data._form || payload.source || 'website';
    const ip  = data._ip ? ` from IP ${data._ip}` : '';
    const line = `SMS/calls consent: YES at ${new Date().toISOString()}${ip} for phone ${consentPhone} via ${via} (opt-in checkbox, not pre-checked; consent language versioned in site Terms).`;
    payload.customFields = payload.customFields || [];
    const dn = payload.customFields.find(f => f.id === FIELD_IDS.deal_notes);
    if (dn) dn.field_value = [dn.field_value, line].filter(Boolean).join('\n');
    else payload.customFields.push({ id: FIELD_IDS.deal_notes, field_value: line });
  }
  // Mirror the lead-temperature field as a hot/warm/cold tag so workflows can trigger on it.
  const tf = (payload.customFields || []).find(f => f.id === FIELD_IDS.lead_temperature);
  const tempTag = tf && { Hot:'hot', Warm:'warm', Cold:'cold' }[tf.field_value];
  if (tempTag) tags = Array.from(new Set([...(tags || []), tempTag]));
  const r = await fetch(GHL_BASE + '/contacts/upsert', { method:'POST', headers: GHL_HEADERS, body: JSON.stringify(payload) });
  if (!r.ok) return r; // surface the GHL error to the router
  let id = null;
  try { const d = await r.json(); id = d && d.contact && d.contact.id; } catch (e) {}
  if (id && Array.isArray(tags) && tags.length) {
    try { await fetch(GHL_BASE + '/contacts/' + encodeURIComponent(id) + '/tags', { method:'POST', headers: GHL_HEADERS, body: JSON.stringify({ tags }) }); } catch (e) {}
  }
  if (id && tempTag === 'hot') await notifyDiscord(id, payload, tags);
  return { ok: true, status: 200, json: async () => ({ contact: { id } }), text: async () => '' };
}

// ---- handlers ----
async function handleIntake(data){
  const tags = ['source-website-intake', ...laneTags(data)];
  if (data._src === 'notebuyer') tags.push('note-buyer', 'note-buyer-inquiry');
  const payload = {
    email: data.email, firstName: data.first_name||'', lastName: data.last_name||'', phone: data.phone||'',
    source: 'Website', locationId: GHL_LOCATION_ID, customFields: baseFields('Investor','Hot','Website')
  };
  if (data.investing_with)   payload.customFields.push({ id: FIELD_IDS.investing_with,   field_value: INVESTING_WITH_MAP[data.investing_with] || data.investing_with });
  if (data.investment_range) payload.customFields.push({ id: FIELD_IDS.investment_range, field_value: INVESTMENT_RANGE_MAP[data.investment_range] || data.investment_range });
  const notes = [data.message||'', utmNote(data)].filter(Boolean).join('\n');
  if (notes) payload.customFields.push({ id: FIELD_IDS.deal_notes, field_value: notes });
  return submit(payload, tags, data);
}

async function handleCalculator(data){
  const n = (data.first_name || data.last_name) ? { first: data.first_name||'', last: data.last_name||'' } : splitName(data.name);
  const payload = {
    email: data.email, firstName: n.first, lastName: n.last,
    source: 'Calculator', locationId: GHL_LOCATION_ID,
    customFields: baseFields('Investor','Hot','Calculator')
  };
  // Log the figures the lead actually ran, so a booked call opens with their numbers in hand.
  const inp = data.inputs || {};
  const calcParts = [];
  if (inp.bal   != null) calcParts.push('Balance/cash: $' + inp.bal);
  if (inp.rate  != null) calcParts.push('Current return: ' + inp.rate + '%');
  if (inp.rent  != null) calcParts.push('Monthly rent: $' + inp.rent);
  if (inp.costs != null) calcParts.push('Costs: $' + inp.costs);
  if (inp.cash  != null) calcParts.push('Cash in: $' + inp.cash);
  const calcNote = calcParts.length ? ('Calculator inputs — ' + calcParts.join(' · ')) : '';
  const notes = [calcNote, utmNote(data)].filter(Boolean).join('\n');
  if (notes) payload.customFields.push({ id: FIELD_IDS.deal_notes, field_value: notes });
  // Personalized results link: the same encoded URL the page builds, so Email 1 deep-links to THEIR numbers on any device.
  const L = data.lane || 'income';
  const q = (L === 'operator')
    ? ('lane=operator&rent=' + (inp.rent||0) + '&costs=' + (inp.costs||0) + '&cash=' + (inp.cash||0))
    : ('lane=' + encodeURIComponent(L) + '&bal=' + (inp.bal||0) + '&rate=' + (inp.rate||0));
  payload.customFields.push({ id: FIELD_IDS.numbers_link,
    field_value: 'https://takenotescapital.com/your-numbers.html?' + q });
  return submit(payload, ['source-calculator', ...laneTags(data)], data);
}

async function handleNewsletter(data){
  const payload = {
    email: data.email,
    source: 'TNC Newsletter', locationId: GHL_LOCATION_ID,
    customFields: baseFields('Investor','Cold','Newsletter')
  };
  // Optional self-ID on the signup form -> write situation to the investing_with custom field +
  // avatar tag (reuses the blog form's maps so the welcome emails can merge the situation back).
  if (data.situation && BLOG_INVESTOR_TYPE_MAP[data.situation])
    payload.customFields.push({ id: FIELD_IDS.investing_with, field_value: BLOG_INVESTOR_TYPE_MAP[data.situation] });
  const avatarTag = BLOG_AVATAR_TAG[data.situation];
  return submit(payload, ['source-newsletter', 'consent-newsletter', ...(avatarTag ? [avatarTag] : [])], data);
}

async function handleVideo(data){
  const tag = VIDEO_TAG[data.event];
  if (!tag) return { ok: true, json: async () => ({ contact: { id: null } }) };
  const temp = (data.event === 'gate' || data.event === 'completed') ? 'Hot' : 'Warm';
  const payload = {
    email: data.email,
    source: 'Pitch Video', locationId: GHL_LOCATION_ID,
    customFields: baseFields('Investor', temp, 'Pitch Video')
  };
  return submit(payload, ['source-pitch-video', tag, ...laneTags(data)], data);
}

async function handleBlog(data){
  const email = (data.email || '').trim().toLowerCase();
  if (!email) return { ok: true, json: async () => ({ contact: { id: null } }) }; // stray comment, no junk contact
  const srcTags = Array.isArray(data.source_tags) ? data.source_tags : [];
  const avatarTag = BLOG_AVATAR_TAG[data.investor_type];
  const tags = Array.from(new Set(['source-blog', 'blog-lead', ...srcTags, ...(avatarTag ? [avatarTag] : [])]));
  const payload = {
    email, firstName: data.first_name || '',
    source: 'Blog', locationId: GHL_LOCATION_ID, customFields: baseFields('Investor','Warm','Blog')
  };
  if (data.investor_type) payload.customFields.push({ id: FIELD_IDS.investing_with, field_value: BLOG_INVESTOR_TYPE_MAP[data.investor_type] || data.investor_type });
  return submit(payload, tags, data);
}

async function handleLanding(data){
  const page = ['sdira','401k','private'].includes(data.page) ? data.page : 'private';
  const payload = {
    email: data.email, firstName: data.first_name||'', lastName: data.last_name||'', phone: data.phone||'',
    source: `Landing: ${page}`, locationId: GHL_LOCATION_ID,
    customFields: baseFields('Investor','Warm','Landing Page')
  };
  if (LANDING_INVESTING_WITH[page]) payload.customFields.push({ id: FIELD_IDS.investing_with, field_value: LANDING_INVESTING_WITH[page] });
  const notes = [ data.qualifier ? `Landing (${page}) qualifier: ${data.qualifier}` : '', utmNote(data) ].filter(Boolean).join('\n');
  if (notes) payload.customFields.push({ id: FIELD_IDS.deal_notes, field_value: notes });
  // Postcard scan tracking: a sanitized ?src= (e.g. pc1-qr / pc-typed) -> filterable source tag.
  const srcTag = String(data.src||'').toLowerCase().replace(/[^a-z0-9-]/g,'').slice(0,40);
  const avatarTag = LANDING_AVATAR_TAG[page];
  return submit(payload, [`source-landing-${page}`, 'landing-lead', ...(avatarTag ? [avatarTag] : []), ...(srcTag ? ['src-'+srcTag] : [])], data);
}

async function handleBuyBox(data){
  const assets = data.asset_types || [];
  let noteType = '';
  if (assets.includes('performing') && assets.includes('non_performing')) noteType = 'Both';
  else if (assets.includes('performing')) noteType = 'Performing';
  else if (assets.includes('non_performing')) noteType = 'NPN';
  const liens = data.lien_positions || [];
  const lienValue = liens.length ? (LIEN_MAP[liens[0]] || liens[0]) : '';
  const states = data.target_states || [];
  const isNationwide = states.includes('nationwide');
  let targetStateValue = '';
  if (isNationwide) targetStateValue = 'Other';
  else if (states.length === 1) targetStateValue = states[0];
  else if (states.length > 0) targetStateValue = 'Other';
  const investValue = BUYBOX_INVESTMENT_MAP[data.investment_amount || ''] || '';
  const decisionSpeedValue = DECISION_SPEED_MAP[data.decision_speed] || '';
  const maxLtvValue = MAX_LTV_MAP[data.max_ltv] || '';

  const bb = ['--- NOTE BUYER BUY BOX ---'];
  if (assets.length) bb.push('Asset Types: ' + assets.map(a => a === 'non_performing' ? 'Non-Performing' : 'Performing').join(', '));
  if (liens.length)  bb.push('Lien Positions: ' + liens.map(l => l === 'senior_1st' ? 'Senior (1st)' : l === 'junior_2nd' ? 'Junior (2nd)' : 'Unsecured').join(', '));
  if (isNationwide)  bb.push('Target States: NATIONWIDE'); else if (states.length) bb.push('Target States: ' + states.join(', '));
  if (investValue)   bb.push('Investment Per Deal: ' + investValue);
  if (decisionSpeedValue) bb.push('Decision Speed: ' + decisionSpeedValue);
  if (maxLtvValue)   bb.push('Max LTV: ' + maxLtvValue);
  if (data.preferences) bb.push('Additional Preferences: ' + data.preferences);
  const utm = utmNote(data); if (utm) bb.push(utm);

  const payload = {
    email: data.email, firstName: data.first_name||'', lastName: data.last_name||'', phone: data.phone||'',
    source: 'Website', locationId: GHL_LOCATION_ID,
    customFields: [ ...baseFields('Buyer','Hot','Website'), { id: FIELD_IDS.buy_box_details, field_value: bb.join('\n') } ]
  };
  if (noteType)           payload.customFields.push({ id: FIELD_IDS.note_type_interest, field_value: noteType });
  if (lienValue)          payload.customFields.push({ id: FIELD_IDS.lien_position,      field_value: lienValue });
  if (targetStateValue)   payload.customFields.push({ id: FIELD_IDS.target_state,       field_value: targetStateValue });
  if (investValue)        payload.customFields.push({ id: FIELD_IDS.investment_range,   field_value: investValue });
  if (data.preferences)   payload.customFields.push({ id: FIELD_IDS.deal_notes,         field_value: data.preferences });
  if (decisionSpeedValue) payload.customFields.push({ id: FIELD_IDS.decision_speed,     field_value: decisionSpeedValue });
  if (maxLtvValue)        payload.customFields.push({ id: FIELD_IDS.max_ltv,            field_value: maxLtvValue });
  return submit(payload, ['source-buybox', 'buybox-submission', 'note-buyer'], data);
}

// Durable record of a physical-mail opt-out -> a dedicated Discord channel (its own webhook env
// var, falling back to the new-lead webhook so a request is never silently lost). THIS POST IS THE
// SUPPRESSION LIST: the mailing address posted here is what gets filtered out of the next drop.
// Never throws (a Discord hiccup must not fail the opt-out).
// Neutralize untrusted form text before it enters a Discord embed: coerce to string, strip control
// chars + newlines, escape Discord markdown (and @ to kill mentions), hard-cap length.
function cleanField(v, max){
  const s = String(v == null ? '' : v)
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/([\\*_~`|>\[\]()@])/g, '\\$1')
    .trim()
    .slice(0, max || 256);
  return s || '—';
}
// Returns TRUE only if the opt-out record was actually stored (Discord accepted the post), so the
// caller can FAIL CLOSED — we never tell someone they are removed when we hold no record.
async function notifyOptout(o){
  const url = process.env.DISCORD_WEBHOOK_MAIL_OPTOUT || process.env.DISCORD_WEBHOOK_NEW_LEAD;
  if (!url) return false;
  const embed = {
    title: '🚫 Mail opt-out — suppress before next drop',
    color: 0xE85D5D,
    fields: [
      { name: 'Name',   value: cleanField(o.name, 120),  inline: true },
      { name: 'Email',  value: cleanField(o.email, 120), inline: true },
      { name: 'Source', value: cleanField(o.source, 40), inline: true },
      { name: 'Mailing address to suppress', value: cleanField(o.addrStr, 300) }
    ],
    timestamp: new Date().toISOString(),
    footer: { text: 'Take Notes Capital — Mail Suppression' }
  };
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'TNC Mail Opt-Out', allowed_mentions: { parse: [] }, embeds: [embed] }) });
    return res.ok || res.status === 204;
  } catch (e) { return false; }
}

// Physical-mail opt-out. Email is NOT required: mail suppression matches on the mailing ADDRESS,
// and most postcard recipients are not GHL contacts. The Discord post above is the durable record
// we suppress against; GHL gets only a 'mail-optout' tag, and only when a real email is present
// (GHL keys contacts by email). We deliberately send NO custom fields on that upsert, so an
// existing contact's data is never overwritten just because they asked to stop physical mail.
async function handleMailOptout(data){
  const name   = (data.full_name || [data.first_name, data.last_name].filter(Boolean).join(' ')).trim();
  const street = String(data.street||'').trim();
  const city   = String(data.city||'').trim();
  const state  = String(data.state||'').trim();
  const zip    = String(data.zip||'').trim();
  const email  = String(data.email||'').trim().toLowerCase();
  const addrStr = [street, [city, state].filter(Boolean).join(', '), zip].filter(Boolean).join(' · ');

  // Ignore empty/junk submits (no address and no email) with a silent 200.
  if (!street && !zip && !EMAIL_RE.test(email)) {
    return { ok: true, status: 200, json: async () => ({ contact: { id: null } }), text: async () => '' };
  }

  // Store the durable record first. FAIL CLOSED if it did not store, so the page shows its email
  // fallback rather than a false "you are removed". Source is set server-side, not from the body.
  const recorded = await notifyOptout({ name, addrStr, email, source: 'postcard' });
  if (!recorded) {
    return { ok: false, status: 502, json: async () => ({}), text: async () => 'opt-out not recorded' };
  }

  if (EMAIL_RE.test(email)) {
    // tag-only upsert, no field writes. Pass {} (not the raw request) so a crafted body can never
    // smuggle sms_consent/phone through submit() and forge consent on a contact matched by email.
    const payload = { email, locationId: GHL_LOCATION_ID };
    try { await submit(payload, ['mail-optout', 'source-postcard-optout'], {}); } catch (e) {}
  }
  return { ok: true, status: 200, json: async () => ({ contact: { id: null } }), text: async () => '' };
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  let data;
  try { data = JSON.parse(event.body); } catch { return { statusCode: 400, body: JSON.stringify({ error: 'Bad request' }) }; }

  // Real client IP (server-side, from Netlify's edge header) for the SMS/calls consent audit trail.
  data._ip = event.headers['x-nf-client-connection-ip'] || (event.headers['x-forwarded-for'] || '').split(',')[0].trim() || '';

  // Bot traps: respond 200 so bots get no signal, but do nothing.
  if (data._hp) return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ success: true }) };
  if (typeof data._elapsed === 'number' && data._elapsed >= 0 && data._elapsed < 2000) {
    return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ success: true }) };
  }

  // Email required + valid for every form except blog (which handles its own comment/opt-in split).
  const email = (data.email || '').trim().toLowerCase();
  if (data._form !== 'blog' && data._form !== 'mailOptout') {
    if (!EMAIL_RE.test(email)) return { statusCode: 400, body: JSON.stringify({ error: 'A valid email is required.' }) };
    data.email = email;
  }

  try {
    let resp;
    switch (data._form) {
      case 'buybox':      resp = await handleBuyBox(data);    break;
      case 'blog':        resp = await handleBlog(data);      break;
      case 'landing':     resp = await handleLanding(data);   break;
      case 'calculator':  resp = await handleCalculator(data);break;
      case 'newsletter':  resp = await handleNewsletter(data);break;
      case 'pitch-video': resp = await handleVideo(data);     break;
      case 'mailOptout':  resp = await handleMailOptout(data);break;
      default:            resp = await handleIntake(data);
    }
    if (resp.ok) {
      const result = await resp.json();
      return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ success: true, contactId: result.contact?.id }) };
    } else {
      const errorText = await resp.text();
      return { statusCode: resp.status, body: JSON.stringify({ error: errorText }) };
    }
  } catch (err) {
    return { statusCode: 500, body: JSON.stringify({ error: 'Internal server error' }) };
  }
};
