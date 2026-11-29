import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { containsCondition, isDate } from './demand-filters.mjs';

const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
const defaultFile = join(configHome, 'market-insights', 'workbench-source-templates.json');
const categoryLabels = ['一级类目', '二级类目', '三级类目'];
let loaded;

async function templates() {
  loaded ??= readFile(process.env.WORKBENCH_SOURCE_TEMPLATES ||
    new URL('./workbench-source-templates.json', import.meta.url), 'utf8').catch(error => {
    if (error.code === 'ENOENT' && !process.env.WORKBENCH_SOURCE_TEMPLATES) return readFile(defaultFile, 'utf8');
    throw error;
  }).then(JSON.parse).catch(error => {
    loaded = undefined;
    throw error;
  });
  return loaded;
}

export async function tableTemplate(kind) {
  const template = (await templates()).main?.[kind];
  if (template?.method !== 'POST' || template.path !== '/api/reportFormItem/getCardData' ||
      template.body?.formChartType !== 'MERGE_LIST') throw new Error('Invalid table request template.');
  return template;
}

function configs(body) {
  return Object.fromEntries(body.cardDataConfigList.map(item => [item.type, item.cardDataConfigElement]));
}

export const KEYWORD_METRICS = new Map([['search', '搜索指数'], ['click', '点击指数'], ['payment', '支付指数']]);

export async function keywordTrendTemplate(metric) {
  const template = (await templates()).keywordTrend?.[metric];
  if (template?.method !== 'POST' || template.path !== '/api/reportFormItem/getCardData' ||
      template.body?.formChartType !== 'LINE') throw new Error('Invalid keyword trend template.');
  return template;
}

export function keywordTrendRequest(template, selection) {
  const body = structuredClone(template.body);
  const [dates, category, keyword] = configs(body).QUERY_CONDITION.queryConfigList[0].queryList;
  dates.disableConvertTimeType = true;
  dates.timeType = 'YEAR_MONTH_DAY';
  Object.assign(dates.conditionItems[0], {
    queryConditionType: 'BETWEEN', keys: [selection.start + ' 00:00:00', selection.end + ' 23:59:59'],
  });
  category.conditionItems[0].keys = [selection.path[0]];
  keyword.conditionItems[0].keys = [selection.keyword];
  body.cancelToken = randomUUID();
  return body;
}

export function keywordTrendPoints(template, data, selection) {
  if (!Array.isArray(data?.cardData)) throw new Error('Unexpected trend response.');
  if (!data.cardData.length) return [];
  const fields = configs(template.body).FIELD.fieldConfigList;
  const columnIds = (data.columnHeadList ?? []).map(group => group.cardHeadItemList?.at(-1)?.fieldId);
  const index = label => columnIds.indexOf(fields.find(field => field.aliasName === label)?.cardFieldId);
  const dateColumn = index('统计日期');
  const valueColumn = index(KEYWORD_METRICS.get(selection.metric));
  if (dateColumn < 0 || valueColumn < 0) throw new Error('Unexpected trend columns.');
  const points = new Map();
  for (const row of data.cardData) {
    const date = String(row.columns?.[dateColumn] ?? '').slice(0, 10);
    const value = row.origs?.[valueColumn];
    if (isDate(date) && date >= selection.start && date <= selection.end && typeof value === 'number' && Number.isFinite(value)) {
      points.set(date, value);
    }
  }
  return [...points].sort(([left], [right]) => left.localeCompare(right)).map(([date, value]) => ({ date, value }));
}

export function tableRequest(template, kind, selection) {
  const body = structuredClone(template.body);
  const config = configs(body);
  const dates = [selection.start + ' 00:00:00', selection.end + ' 23:59:59'];
  const dynamic = config.DYNAMIC_PARAMETER.dynamicParameterList;
  if (kind === 'products') {
    config.DYNAMIC_PARAMETER.dynamicParameterList = dynamic.flatMap(parameter => {
      const depth = categoryLabels.indexOf(parameter.name);
      if (depth < 0) return [parameter];
      if (!selection.path[depth]) return [];
      parameter.defaultValueList = [selection.path[depth]];
      return [parameter];
    });
  } else {
    const captured = config.QUERY_CONDITION.queryConfigList[0];
    // The saved keyword request came from a three-level selection. This is the source's field order.
    const depths = [null, 2, 0, 1];
    if (captured.queryList.length !== depths.length || captured.queryList.some((condition, index) =>
      condition.conditionItems?.[0]?.queryConditionType !== (index ? 'IN' : 'BETWEEN'))) {
      throw new Error('The keyword filter template does not match the captured source fields.');
    }
    captured.queryList = captured.queryList.flatMap((condition, index) => {
      const depth = depths[index];
      if (depth === null) {
        condition.conditionItems[0].keys = dates;
        return [condition];
      }
      if (depth === undefined) return [condition];
      if (!selection.path[depth]) return [];
      condition.conditionItems[0].keys = [selection.path[depth]];
      return [condition];
    });
    dynamic.find(parameter => parameter.name === '日期').defaultValueList = dates;
  }
  const fieldId = alias => config.FIELD.fieldConfigList.find(item => item.aliasName === alias).collectionFieldId;
  const field = fieldId(kind === 'products' ? '商品名称' : '关键词');
  const queryList = [];
  if (selection.terms?.length) queryList.push(containsCondition(field, selection.terms));
  if (selection.exact) {
    const exactField = kind === 'products' ? fieldId('商品ID') : field;
    queryList.push({
      fieldId: exactField, andCondition: true,
      conditionItems: [{ fieldId: exactField, queryConditionType: 'IN', keys: [selection.exact] }],
    });
  }
  if (selection.search) {
    if (kind === 'products') {
      const fields = [field, fieldId('商品ID'), fieldId('店铺标题')];
      queryList.push({
        fieldId: field, andCondition: false,
        conditionItems: fields.map(fieldId => ({ fieldId, queryConditionType: 'CONTAINS', keys: [selection.search] })),
      });
    } else queryList.push(containsCondition(field, [selection.search]));
  }
  if (queryList.length) {
    if (config.QUERY_CONDITION) config.QUERY_CONDITION.queryConfigList[0].queryList.push(...queryList);
    else body.cardDataConfigList.push({
      type: 'QUERY_CONDITION',
      cardDataConfigElement: { queryConfigList: [{ cardQueryType: 'CARD_DATA_COLLECTION_QUERY', queryList }] },
    });
  }
  Object.assign(config.PAGE, { pageIndex: selection.page, pageSize: selection.pageSize, needCount: true });
  body.cancelToken = randomUUID();
  return body;
}

function plain(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value !== 'string') return '';
  return value.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (_, entity) => ({
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'",
  })[entity]).trim();
}

function safeUrl(value) {
  const text = plain(value);
  if (!text) return null;
  try {
    const url = new URL(text.startsWith('//') ? 'https:' + text : text);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function tableRows(template, kind, data, selection) {
  if (!Array.isArray(data?.cardData) || (data.cardData.length && !Array.isArray(data.columnHeadList))) {
    throw new Error('Unexpected table response.');
  }
  const fields = configs(template.body).FIELD.fieldConfigList;
  const columnIds = (data.columnHeadList ?? []).map(group => group.cardHeadItemList?.at(-1)?.fieldId);
  const fieldId = (alias, location, occurrence = 0) =>
    fields.filter(field => field.aliasName === alias && field.location === location)[occurrence]?.cardFieldId;

  const rows = data.cardData.map((row, index) => {
    const dimensions = data.rowHeadList?.[index]?.cardHeadItemList ?? [];
    const dimension = (alias, occurrence) => plain(dimensions.find(head =>
      head.fieldId === fieldId(alias, 'ROW', occurrence))?.displayValue);
    const columnIndex = (alias, occurrence) => columnIds.indexOf(fieldId(alias, 'COLUMN', occurrence));
    const value = (alias, occurrence) => row.columns?.[columnIndex(alias, occurrence)];
    const numeric = alias => {
      const original = row.origs?.[columnIndex(alias)];
      return typeof original === 'number' && Number.isFinite(original) ? original : null;
    };
    const column = (alias, occurrence) => plain(value(alias, occurrence));
    if (kind === 'keywords') {
      return {
        keyword: dimension('关键词') || dimension('关键词', 1),
        searchIndex: column('搜索指数'), searchChange: column('环比增幅'),
        clickIndex: column('点击指数'), clickChange: column('环比增幅', 1),
        clickRate: column('点击率'), paymentIndex: column('支付指数'),
        paymentChange: column('环比增幅', 2), paymentRate: column('支付转化率'),
        searchValue: numeric('搜索指数'), clickValue: numeric('点击指数'), paymentValue: numeric('支付指数'),
      };
    }
    return {
      name: column('商品标题') || dimension('商品名称'), productId: dimension('商品ID'),
      store: dimension('店铺标题'), storeType: dimension('店铺类型'), brand: dimension('品牌'),
      statDate: dimension('统计日期'), imageUrl: safeUrl(value('商品图片URL')), productUrl: safeUrl(value('商品详情URL')),
      sales: column('总成交额'), salesChange: column('成交额环比'), quantity: column('总成交量'),
      quantityChange: column('成交量环比'), price: column('件单价'), priceChange: column('单价环比'),
    };
  });
  return {
    rows, page: selection.page, pageSize: selection.pageSize,
    total: Number.isInteger(data.page?.total) ? data.page.total : null, fetchedAt: new Date().toISOString(),
  };
}
