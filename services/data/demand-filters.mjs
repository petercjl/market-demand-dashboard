import { randomUUID } from 'node:crypto';

export const ROOT_GROUPS = [
  ['all', '全部'], ['audience', '人群'], ['scene', '场景'], ['style', '风格'],
  ['category', '品类'], ['attribute', '属性'], ['function', '功能'], ['brand', '品牌'],
  ['custom', '定制'], ['other', '其他'],
].map(([id, label]) => ({ id, label }));

export function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function conditions(fields, selection) {
  const range = {
    andCondition: true, fieldId: fields.date, disableConvertTimeType: true, timeType: 'YEAR_MONTH_DAY',
    conditionItems: [{
      queryConditionType: 'BETWEEN', fieldId: fields.date,
      keys: [selection.start + ' 00:00:00', selection.end + ' 23:59:59'],
    }],
  };
  return [range, ...selection.path.map((name, i) => {
    const fieldId = fields['l' + (i + 1)];
    return { andCondition: true, fieldId, conditionItems: [{ queryConditionType: 'IN', fieldId, keys: [name] }] };
  })];
}

export function categoryRequest(config, selection, pageIndex) {
  const dimension = config.dimensions[selection.path.length];
  return {
    fieldId: dimension.fieldId, pageSize: 200, pageIndex, removeSelectedFieldQueryCondition: false,
    queryConditionList: conditions(dimension.fields, selection),
  };
}

export function containsCondition(fieldId, values) {
  return {
    fieldId, andCondition: false,
    conditionItems: values.map(value => ({ fieldId, queryConditionType: 'CONTAINS', keys: [value] })),
  };
}

export function wordRootRequest(config, selection) {
  const group = config.groups[selection.group];
  const body = structuredClone(group.body);
  const filter = body.cardDataConfigList.find(item => item.type === 'QUERY_CONDITION').cardDataConfigElement;
  filter.queryConfigList[0].queryList = conditions(group.fields, selection);
  if (selection.search) {
    const fields = body.cardDataConfigList.find(item => item.type === 'FIELD').cardDataConfigElement.fieldConfigList;
    const field = fields.find(item => item.aliasName === '词根');
    filter.queryConfigList[0].queryList.push(containsCondition(field.collectionFieldId, [selection.search]));
  }
  const pagination = body.cardDataConfigList.find(item => item.type === 'PAGE').cardDataConfigElement;
  Object.assign(pagination, { pageIndex: selection.page, pageSize: selection.pageSize, needCount: true });
  body.cancelToken = randomUUID();
  return body;
}
