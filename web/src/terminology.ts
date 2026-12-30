const stages: Record<string, string> = {
  lexer: "词法分析",
  parser: "语法分析",
  semantic: "语义分析",
  analysis: "静态分析",
  verify: "代码校验",
  runtime: "运行时",
};
export const stageName = (stage: string) => stages[stage] ?? stage;
