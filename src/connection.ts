// Only public connection metadata is shared with the UI.
export const connectionStates = {
  missing:    {label:'待连接', action:'填写 API Key', field:'api-key'},
  locked:     {label:'Key 已锁定', action:'解锁 Key', field:'unlock-password'},
  unreadable: {label:'凭据无法读取', action:'更新 API Key', field:'api-key'},
  consent:    {label:'待确认数据处理', action:'确认数据处理', field:'data-consent'},
  permission: {label:'需要服务授权', action:'重新授权', field:'test'},
  untested:   {label:'待验证', action:'测试连接', field:'test'},
  verified:   {label:'已连接', action:'查看连接设置', field:'test'},
  rejected:   {label:'验证失败', action:'更新 API Key', field:'api-key'},
  failed:     {label:'验证失败', action:'重新测试', field:'test'},
} as const;
export type ConnectionState = keyof typeof connectionStates;
export type ConnectionOutcome = 'verified'|'rejected'|'failed';
export const connectionKey = (profileId:string) => 'connectionStatus:'+profileId;
