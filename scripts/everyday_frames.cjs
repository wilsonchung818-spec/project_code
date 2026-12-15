// Two transfer examples per frame: one at work, one outside work.
module.exports = function register(P) {
  P('meanBy', 'What do you mean by [TERM]?', '问清含义', 'by 后放对方刚用过的词或短语。', [['urgent'], ['a light meal']]);
  P('walk', 'Could you walk me through [THING]?', '请对方带你过一遍', 'through 后填流程、步骤或具体经历。', [['the approval process'], ['the booking steps']]);
  P('suchAs', 'For example, [EXAMPLE].', '举一个具体例子', '填一个完整的陈述句，用具体情况解释抽象要求。', [['one order can have two delivery dates'], ['the last bus leaves before the movie ends']]);
  P('soundsLike', 'It sounds like [POINT].', '用自己的话核对理解', 'like 后放完整句子；这是试探性的理解，留给对方纠正的空间。', [['we need a second reviewer'], ['we should bring our own lunch']]);
  P('focusOn', "Let's focus on [THING] for now.", '先聚焦一件事', 'on 后填名词或动名词短语。for now 表示暂时。', [['the checkout error'], ['finding a place to park']]);
  P('howAbout', 'How about [OPTION]?', '轻松提出替代方案', '填名词或动名词短语，不要用 to 加动词。', [['a shorter trial'], ['taking the bus home']]);
  P('worksFor', '[OPTION] works for me.', '表示安排合适', '主语用单数时间、方案或动名词短语。', [['A call after lunch'], ['Saturday morning']]);
  P('takeCare', "I'll take care of [TASK].", '主动认领任务', 'of 后放事项或动名词短语。', [['the meeting notes'], ['dinner tonight']]);
  P('getBack', "I'll get back to you by [TIME].", '约定答复时间', 'by 后填最晚答复时间；承诺回复，不等于承诺已解决。', [['the end of the day'], ['tomorrow morning']]);
  P('wonder', 'Could you [ACTION] when you have a minute?', '礼貌请求协助', '填动词原形开头的动作，适合不紧急的请求。', [['look over this email'], ['send me the recipe']]);
  P('rather', "I'd rather [ACTION] than [OTHER].", '说明倾向与取舍', '两个位置都填动词原形短语，不加 to。', [['fix the cause','hide the error'], ['walk home','wait for the bus']]);
  P('main', 'The main thing is to [GOAL].', '抓住要点', 'to 后填动词原形，突出最重要的目标。', [['keep the data safe'], ['get everyone home safely']]);
  P('miss', 'Did I miss anything about [TOPIC]?', '邀请补充遗漏', 'about 后放本次想再次核对的事项。', [['the rollout plan'], ['the pickup time']]);
  P('startWith', "Let's start with [FIRST].", '提出容易执行的第一步', 'with 后填具体的人、事项或动名词。', [['one test account'], ['a short walk']]);
  P('fineAs', "That's fine as long as [CONDITION].", '有条件地同意', 'as long as 后接完整的现在时从句。', [['we keep a copy'], ['we get back before dark']]);
  P('showMe', 'Can you show me [THING]?', '请对方展示实物或证据', '填名词短语或用 what / where / how 引导的陈述语序从句。', [['what the customer sees'], ['where the bus stops']]);
  P('count', 'You can count on me to [ACTION].', '明确个人承诺', 'to 后填自己能负责并完成的具体动作。', [['send the recap'], ['bring an extra chair']]);
  P('instead', 'Could we [ACTION] instead?', '委婉提出不同做法', 'we 后填动词原形；instead 指代刚讨论的选项。', [['try a smaller group'], ['meet at the station']]);
  P('enough', '[THING] is enough for now.', '界定当前的最低需要', '主语用单数或不可数名词短语；以后仍可追加。', [['A rough estimate'], ['One suitcase']]);
  P('nextStep', 'The next step is to [ACTION].', '把讨论收束为行动', 'to 后填明确、可执行的动词短语。', [['send the draft for review'], ['pick a date']]);
};
