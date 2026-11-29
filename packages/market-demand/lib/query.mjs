const day = 86_400_000;

export class CliError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function invalid(message) {
  throw new CliError('INVALID_INPUT', message);
}

function requireShape(condition) {
  if (!condition) throw new CliError('API_CONTRACT_MISMATCH', '服务返回了无法识别的查询结果。');
}

export function apiConfig(env = process.env) {
  if (!env.MARKET_DEMAND_API_URL) {
    throw new CliError('API_URL_REQUIRED', '请配置 MARKET_DEMAND_API_URL。');
  }
  const base = URL.parse(env.MARKET_DEMAND_API_URL);
  if (!base || !['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new CliError('INVALID_API_URL', '服务地址须为不含凭据、查询或片段的 HTTP(S) URL。');
  }
  if (env.MARKET_DEMAND_TOKEN && base.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) {
    throw new CliError('HTTPS_REQUIRED', '携带令牌访问远程服务时须使用 HTTPS。');
  }
  return { base: base.href.replace(/\/$/, ''), token: env.MARKET_DEMAND_TOKEN };
}

export function apiClient(config) {
  return async (route, params = new URLSearchParams()) => {
    let response;
    try {
      const suffix = params.size ? '?' + params : '';
      response = await fetch(config.base + '/api/v1/demand/' + route + suffix, {
        headers: config.token ? { Authorization: 'Bearer ' + config.token } : {},
        redirect: 'error',
        signal: AbortSignal.timeout(25_000),
      });
    } catch (error) {
      if (error.name === 'TimeoutError') throw new CliError('API_TIMEOUT', '查询超时，可以重试该次只读查询。');
      throw new CliError('API_UNREACHABLE', '无法连接需求分析服务。');
    }
    if ([401, 403].includes(response.status)) throw new CliError('API_ACCESS_DENIED', '当前服务访问授权无效。');
    if (response.status === 400) throw new CliError('INVALID_INPUT', '服务拒绝了查询条件，请核对类目、日期或分页。');
    if (!response.ok) throw new CliError('API_UNAVAILABLE', '需求分析服务暂时无法完成查询。');
    const data = await response.json().catch(() => null);
    requireShape(data && typeof data === 'object' && !Array.isArray(data));
    if (data.sourceStatus === 'login_required') throw new CliError('SOURCE_LOGIN_REQUIRED', '请让服务管理员恢复上游登录。');
    if (data.sourceStatus || data.fetchedAt === null) {
      throw new CliError('SOURCE_UNAVAILABLE', '上游数据暂不可用，请稍后重试或联系服务管理员。');
    }
    return data;
  };
}

function dateString(value) {
  return new Date(value).toISOString().slice(0, 10);
}

function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && dateString(time) === value;
}

export async function dates(api) {
  const { minDate, maxDate } = await api('options');
  if (!minDate && !maxDate) throw new CliError('SOURCE_UNAVAILABLE', '上游统计日期暂不可用。');
  requireShape(isDate(minDate) && isDate(maxDate) && minDate <= maxDate);
  return { minDate, maxDate };
}

function resolveDates(options, { minDate, maxDate }, trend) {
  const { date, start, end } = options;
  if ((date !== undefined && (start !== undefined || end !== undefined)) || (start === undefined) !== (end === undefined)) {
    invalid('使用 --date，或成对传入 --start 与 --end。');
  }
  const last = date ?? end ?? maxDate;
  if (!isDate(last)) invalid('日期格式为 YYYY-MM-DD。');
  const first = date ?? start ?? (trend ? [dateString(Date.parse(last) - 29 * day), minDate].sort().at(-1) : last);
  if (!isDate(first) || first > last || first < minDate || last > maxDate) {
    invalid('日期须位于可用范围 ' + minDate + ' 至 ' + maxDate + '。');
  }
  if (trend && Date.parse(last) - Date.parse(first) >= 366 * day) invalid('单次趋势最多查询 366 天。');
  return { start: first, end: last };
}

function values(items, max, description) {
  const result = (items ?? []).map(value => value.trim());
  if (result.length > max || result.some(value => !value || value.length > 150)) invalid(description + '无效。');
  return result;
}

function positive(value, fallback, max, label) {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > max) {
    invalid(label + '须为 1 至 ' + max + ' 的整数。');
  }
  return Number(value);
}

function parameters(range, category) {
  const params = new URLSearchParams(range);
  for (const item of category) params.append('category', item);
  return params;
}

function rowsOf(data, page, pageSize) {
  requireShape(Array.isArray(data.rows) && data.page === page && data.pageSize === pageSize &&
    typeof data.fetchedAt === 'string' && (data.total === null || Number.isInteger(data.total)));
  return data.rows;
}

function calendarBucket(date, granularity) {
  const at = new Date(date + 'T00:00:00Z');
  if (granularity === 'day') return [date, date, 1];
  if (granularity === 'week') {
    const first = at.valueOf() - (at.getUTCDay() + 6) % 7 * day;
    return [dateString(first), dateString(first + 6 * day), 7];
  }
  const first = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1);
  const next = Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1);
  return [dateString(first), dateString(next - day), (next - first) / day];
}

export function aggregate(points, range, granularity) {
  const buckets = new Map();
  for (let at = Date.parse(range.start); at <= Date.parse(range.end); at += day) {
    const date = dateString(at);
    const [first, last, expectedDays] = calendarBucket(date, granularity);
    const bucket = buckets.get(first) ?? { start: date, end: last < range.end ? last : range.end, value: null, coveredDays: 0, expectedDays };
    const value = points.get(date);
    if (typeof value === 'number' && Number.isFinite(value)) {
      bucket.value = (bucket.value ?? 0) + value;
      bucket.coveredDays += 1;
    }
    buckets.set(first, bucket);
  }
  return [...buckets.values()];
}

async function leafPoints(api, range, category, keyword, metric) {
  const points = new Map();
  const fetchDay = async date => {
    const params = parameters({ start: date, end: date }, category);
    params.set('keyword', keyword);
    params.set('pageSize', '2');
    const data = await api('keywords', params);
    const rows = rowsOf(data, 1, 2);
    requireShape(rows.length <= 1 && rows.every(row => row.keyword === keyword));
    if (rows.length) {
      const value = rows[0][metric + 'Value'];
      requireShape(value === null || (typeof value === 'number' && Number.isFinite(value)));
      points.set(date, value);
    }
  };
  for (let at = Date.parse(range.start); at <= Date.parse(range.end); at += 2 * day) {
    const pair = [fetchDay(dateString(at))];
    if (at + day <= Date.parse(range.end)) pair.push(fetchDay(dateString(at + day)));
    await Promise.all(pair);
  }
  return points;
}

export async function query(command, options, api) {
  if (command === 'dates') return { data: await dates(api) };
  const category = values(options.category, command === 'categories' ? 2 : 3, '类目路径');
  if (command !== 'categories' && !category.length) invalid('至少提供一个 --category。');
  const terms = values(command === 'keywords' ? options.root : options.term, 50, '关联词');
  const search = values(options.search === undefined ? [] : [options.search], 1, '搜索词')[0];
  const trend = command === 'keyword-trend';
  const metric = options.metric ?? 'search';
  const granularity = options.granularity ?? 'day';
  const keyword = trend ? values([options.keyword ?? ''], 1, '精确搜索词')[0] : undefined;
  if (trend && (!['search', 'click', 'payment'].includes(metric) || !['day', 'week', 'month'].includes(granularity))) {
    invalid('趋势指标为 search、click、payment，粒度为 day、week、month。');
  }
  const page = positive(options.page, 1, 10000, '页码');
  const pageSize = positive(options['page-size'], 50, 100, '每页数量');
  const productId = options.id;
  if (productId !== undefined && !/^\d{1,40}$/.test(productId)) invalid('商品 ID 应为数字字符串。');
  const range = resolveDates(options, await dates(api), trend);
  const params = parameters(range, category);
  const scope = { category, ...range };
  if (command === 'categories') {
    const data = await api('categories', params);
    requireShape(Array.isArray(data.items) && data.level === category.length + 1);
    return { scope, data };
  }
  if (trend) {
    let points;
    if (category.length === 1) {
      params.set('keyword', keyword);
      params.set('metric', metric);
      const data = await api('keyword-trend', params);
      requireShape(Array.isArray(data.points) && data.points.every(point =>
        isDate(point.date) && typeof point.value === 'number' && Number.isFinite(point.value)));
      points = new Map(data.points.map(({ date, value }) => [date, value]));
    } else points = await leafPoints(api, range, category, keyword, metric);
    return {
      scope: { ...scope, keyword, metric, granularity },
      data: { points: aggregate(points, range, granularity), aggregation: granularity === 'day' ? 'daily' : 'sum_daily' },
    };
  }
  params.set('page', page);
  params.set('pageSize', pageSize);
  if (search) params.set('search', search);
  if (productId) params.set('productId', productId);
  for (const term of terms) params.append('term', term);
  const data = await api(command, params);
  const rows = rowsOf(data, page, pageSize);
  if (productId) requireShape(rows.every(row => row.productId === productId));
  return {
    scope: { ...scope, ...(search && { search }), ...(productId && { productId }), ...(terms.length && { terms }) },
    data: { rows, fetchedAt: data.fetchedAt, pagination: { page, pageSize, total: data.total,
      hasNext: data.total === null ? rows.length === pageSize : page * pageSize < data.total } },
    ...(command === 'products' && { notes: ['商品成交统计期以每条记录的 statDate 为准。'] }),
  };
}
