# 记忆系统多维度升级 + 对话注入

日期：2026-03-13
操作者：Timmy

## 问题
单一importance维度无法区分重要性、紧迫性、情感强度、行动状态。
导致她反复循环——"我要做X"和"我已经做了X"权重相同，完成的行动被淹没。

## 升级内容

### memory.js
新增字段：
  urgency           1-10  紧迫性
  emotion_intensity 1-10  情感触动深度
  actionable        bool  是否指向具体行动
  completed         bool  行动是否完成
  result            str   完成后发生了什么

getContext新增：
  pending_actions   未完成的行动
  recent_completed  最近完成的行动（含结果）
  high_emotion      高情感强度记忆

压缩规则：有未完成行动的记忆不会被压缩遗忘

### vera.js
内省prompt新增两个块：
  【你说要做但还没做的事】
  【你最近完成的事】

内省输出格式升级：stm_entry/ltm_entry支持完整多维度字段

### web.js
对话prompt同步注入：
  pending_actions、recent_completed、important_ltm

## 目的
让她每次出现（无论内省还是对话）都能清楚看见：
  "我打算做什么（还没做）"
  "我已经做了什么（结果是什么）"
不再靠单一数字判断记忆价值，不再循环遗忘自己做过的事。
