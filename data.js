(function () {
  'use strict';

  const unitTitles = {
    L1: ['日常高频词', '动作与时间', '基础动词短语', '常用三词块', '连接小词', '固定搭配复习'],
    L2: ['时间与工作', '学习与思考', '关系与交流', '行动与责任', '数量与变化', '逻辑与连接'],
    L3: ['日常动作', '想法与感受', '学习与复习', '计划与出行', '原因与结果', '简单句综合'],
    L4: ['工作与生产率', '科技与学习', '社会与机会', '因果与生活', '观点与论证', '教育与成长']
  };

  const rawItems = {
    L1: [
      ['travel', '旅行'], ['schedule', '时间表；日程'], ['usually', '通常'], ['available', '有空的；可用的'],
      ['important', '重要的'], ['different', '不同的'], ['together', '一起'], ['probably', '很可能'],
      ['wake up', '醒来'], ['on time', '准时'], ['a few', '几个；少数'], ['next year', '明年'],
      ['right now', '现在；立刻'], ['each week', '每周'], ['at home', '在家'], ['go out', '出去'],
      ['look for', '寻找'], ['take part', '参加'], ['find out', '查明；弄清楚'], ['deal with', '处理；应对'],
      ['turn on', '打开（设备）'], ['come back', '回来'], ['put off', '推迟'], ['give up', '放弃'],
      ['a lot of', '许多'], ['one by one', '一个接一个'], ['in fact', '事实上'], ['for example', '例如'],
      ['at first', '起初'], ['as well', '也；还'], ['so far', '到目前为止'], ['more than', '超过；多于'],
      ['sooner or later', '迟早'], ['as soon as', '一……就……'], ['because of', '因为；由于'], ['instead of', '而不是；代替'],
      ['according to', '根据；按照'], ['up to', '多达；取决于'], ['such as', '例如；诸如'], ['plenty of', '大量的；充足的'],
      ['in the end', '最后；最终'], ['by the way', '顺便说一下'], ['as a result', '结果；因此'], ['ready for', '为……做好准备'],
      ['interested in', '对……感兴趣'], ['different from', '与……不同'], ['good at', '擅长'], ['wait for', '等待']
    ],
    L2: [
      ['at the same time', '同时'], ['in recent years', '近年来'], ['from time to time', '不时；偶尔'], ['in the long run', '从长远看'],
      ['in the short term', '短期内'], ['a period of time', '一段时间'], ['during working hours', '在工作时间内'], ['on a daily basis', '每天；按日的'],
      ['make a decision', '作决定'], ['pay attention to', '注意'], ['come up with', '想出；提出'], ['find a solution', '找到解决办法'],
      ['deal with a problem', '处理问题'], ['get used to', '习惯于'], ['in other words', '换句话说'], ['to some extent', '在某种程度上'],
      ['get along with', '与……相处'], ['spend time with', '与……共度时间'], ['take care of', '照顾；处理'], ['keep in touch', '保持联系'],
      ['make friends with', '与……交朋友'], ['have an effect on', '对……产生影响'], ['in the workplace', '在工作场所'], ['learn from experience', '从经验中学习'],
      ['look forward to', '期待'], ['make use of', '利用'], ['take part in', '参加'], ['be responsible for', '对……负责'],
      ['in charge of', '负责；主管'], ['work on a plan', '制定计划'], ['take a short break', '短暂休息'], ['all day long', '整天'],
      ['more and more', '越来越多'], ['less and less', '越来越少'], ['as a whole', '作为整体；总体上'], ['one after another', '一个接一个'],
      ['a wide range of', '各种各样的；广泛的'], ['a large amount of', '大量的'], ['an increasing number of', '越来越多的'], ['at a lower cost', '以更低的成本'],
      ['according to research', '根据研究'], ['for this reason', '由于这个原因'], ['on the other hand', '另一方面'], ['as a result of', '作为……的结果；由于'],
      ['in addition to', '除……之外还'], ['compared with other', '与其他……相比'], ['in terms of', '就……而言'], ['rather than simply', '而不是仅仅']
    ],
    L3: [
      ['I usually wake up at seven in the morning.', '我通常早上七点醒来。', ['I usually wake up', 'at seven in the morning.']],
      ['She takes the bus to school every day.', '她每天乘公交车去学校。', ['She takes the bus', 'to school every day.']],
      ['We have no time to finish today.', '我们今天没有时间完成了。', ['We have no time', 'to finish today.']],
      ['He is looking for a new job now.', '他现在正在找一份新工作。', ['He is looking for', 'a new job now.']],
      ['The meeting starts at nine on Monday.', '会议在星期一上午九点开始。', ['The meeting starts', 'at nine on Monday.']],
      ['Please send me the report this afternoon.', '请今天下午把报告发给我。', ['Please send me the report', 'this afternoon.']],
      ['I need more time to check the answer.', '我需要更多时间检查答案。', ['I need more time', 'to check the answer.']],
      ['They arrived at the station before dark.', '他们在天黑前到达了车站。', ['They arrived at the station', 'before dark.']],

      ['I think this idea is very useful.', '我认为这个想法很有用。', ['I think this idea', 'is very useful.']],
      ['I feel better after a short break.', '短暂休息后我感觉好多了。', ['I feel better', 'after a short break.']],
      ['This problem is harder than I expected.', '这个问题比我想象的更难。', ['This problem is harder', 'than I expected.']],
      ['I am not sure about the answer.', '我不确定答案是什么。', ['I am not sure', 'about the answer.']],
      ['It is important to ask for help.', '寻求帮助很重要。', ['It is important', 'to ask for help.']],
      ['We should focus on the main problem.', '我们应该关注主要问题。', ['We should focus on', 'the main problem.']],
      ['That sounds like a good plan to me.', '在我看来，那听起来是个好计划。', ['That sounds like', 'a good plan to me.']],
      ['I hope we can work together again.', '我希望我们还能再次合作。', ['I hope we can', 'work together again.']],

      ['I read for thirty minutes every evening.', '我每天晚上阅读三十分钟。', ['I read for thirty minutes', 'every evening.']],
      ['Please write down the new words carefully.', '请仔细写下这些新单词。', ['Please write down', 'the new words carefully.']],
      ['I can understand the first part of the passage.', '我能理解这篇文章的第一部分。', ['I can understand the first part', 'of the passage.']],
      ['She made a few mistakes in the test.', '她在考试中犯了几个错误。', ['She made a few mistakes', 'in the test.']],
      ['We need to review these words tomorrow morning.', '我们明天早上需要复习这些单词。', ['We need to review these words', 'tomorrow morning.']],
      ['He tried several times before he succeeded.', '他成功前尝试了好几次。', ['He tried several times', 'before he succeeded.']],
      ['Practice is more important than speed at first.', '起初，练习比速度更重要。', ['Practice is more important', 'than speed at first.']],
      ['I wrote a short paragraph about my weekend.', '我写了一个关于我周末的短段落。', ['I wrote a short paragraph', 'about my weekend.']],

      ['I will call you when I get home.', '我到家后会给你打电话。', ['I will call you', 'when I get home.']],
      ['We decided to leave early to avoid traffic.', '我们决定早点出发以避开交通拥堵。', ['We decided to leave early', 'to avoid traffic.']],
      ['She has already finished her homework tonight.', '她今晚已经完成了作业。', ['She has already finished', 'her homework tonight.']],
      ['The train left five minutes before we arrived.', '火车在我们到达前五分钟离开了。', ['The train left five minutes', 'before we arrived.']],
      ['He gave me some useful advice yesterday.', '他昨天给了我一些有用的建议。', ['He gave me', 'some useful advice yesterday.']],
      ['I need to buy a gift for my mother.', '我需要给妈妈买一份礼物。', ['I need to buy a gift', 'for my mother.']],
      ['We plan to take a walk after dinner.', '我们计划晚饭后散步。', ['We plan to take a walk', 'after dinner.']],
      ['Could you tell me how to get there?', '你能告诉我怎么去那里吗？', ['Could you tell me', 'how to get there?']],

      ['The road was wet because it rained last night.', '路面是湿的，因为昨晚下雨了。', ['The road was wet', 'because it rained last night.']],
      ['I missed the bus, so I arrived late.', '我错过了公交车，所以到晚了。', ['I missed the bus,', 'so I arrived late.']],
      ['She studied hard, and her English improved quickly.', '她努力学习，英语进步很快。', ['She studied hard,', 'and her English improved quickly.']],
      ['The shop was closed, so we went home.', '商店关门了，所以我们回了家。', ['The shop was closed,', 'so we went home.']],
      ['It was too cold to walk outside.', '天气太冷了，没法在外面走。', ['It was too cold', 'to walk outside.']],
      ['We stayed inside because the weather was bad.', '因为天气不好，我们待在室内。', ['We stayed inside', 'because the weather was bad.']],
      ['He forgot his key, so he waited outside.', '他忘带钥匙了，所以在外面等着。', ['He forgot his key,', 'so he waited outside.']],
      ['I turned off the light before going to bed.', '我睡觉前关了灯。', ['I turned off the light', 'before going to bed.']],

      ['The first step is always the hardest one.', '第一步总是最难的。', ['The first step', 'is always the hardest one.']],
      ['I need a quiet place to study tonight.', '我今晚需要一个安静的学习场所。', ['I need a quiet place', 'to study tonight.']],
      ['We talked about the problem for an hour.', '我们讨论这个问题一个小时。', ['We talked about the problem', 'for an hour.']],
      ['She asked me to help with the project.', '她请我帮忙完成这个项目。', ['She asked me to help', 'with the project.']],
      ['This book is easy to read and understand.', '这本书很容易读，也容易理解。', ['This book is easy', 'to read and understand.']],
      ['I usually check my schedule before making plans.', '我制定计划前通常会查看日程。', ['I usually check my schedule', 'before making plans.']],
      ['The new system will save us hours of work.', '新系统将为我们节省数小时的工作。', ['The new system', 'will save us hours of work.']],
      ['Please let me know if you need anything.', '如果需要任何东西，请告诉我。', ['Please let me know', 'if you need anything.']],
      ['You can ask me again after the class.', '你可以在下课后再次问我。', ['You can ask me again', 'after the class.']]
    ],
    L4: [
      ['Many people today work longer hours than they did before.', '如今许多人比过去工作更长时间。', ['Many people today', 'work longer hours', 'than they did before.']],
      ['Higher productivity should give workers much more time to rest.', '更高的生产率本应给工人更多休息时间。', ['Higher productivity should give workers', 'much more time to rest.']],
      ['Some jobs are easier to do because machines can work quickly.', '有些工作更容易完成，因为机器能快速工作。', ['Some jobs are easier to do', 'because machines can work quickly.']],
      ['The working week became shorter in many countries after the war.', '战后许多国家的工作周变短了。', ['The working week became shorter', 'in many countries', 'after the war.']],
      ['Most workers want more free time to spend with their families.', '大多数工人希望有更多空闲时间陪伴家人。', ['Most workers want more free time', 'to spend with their families.']],
      ['The change in working hours did not happen at the same time.', '工作时间的变化并不是同时发生的。', ['The change in working hours', 'did not happen', 'at the same time.']],
      ['Recent research shows that income and free time are closely connected.', '近期研究表明收入与空闲时间密切相关。', ['Recent research shows', 'that income and free time', 'are closely connected.']],
      ['People often accept a new idea when it explains their daily experience.', '当新想法能解释日常生活时，人们往往更容易接受它。', ['People often accept a new idea', 'when it explains', 'their daily experience.']],

      ['The internet makes it possible for people to learn almost anywhere.', '互联网使人们几乎可以在任何地方学习。', ['The internet makes it possible', 'for people to learn', 'almost anywhere.']],
      ['Many students use online tools to organize their notes and tasks.', '许多学生使用在线工具整理笔记和任务。', ['Many students use online tools', 'to organize their notes and tasks.']],
      ['Machines can often finish some jobs faster than human workers.', '机器往往能比人类工人更快完成某些工作。', ['Machines can often finish some jobs', 'faster than human workers.']],
      ['New technology may change the kind of skills that workers need.', '新技术可能改变工人所需要的技能类型。', ['New technology may change', 'the kind of skills', 'that workers need.']],
      ['Some people worry that machines will take too many jobs.', '有些人担心机器会取代太多工作岗位。', ['Some people worry', 'that machines will take', 'too many jobs.']],
      ['Others believe that new machines will create better work in the future.', '另一些人相信新机器未来会创造更好的工作。', ['Others believe that new machines', 'will create better work', 'in the future.']],
      ['A useful tool should help people solve problems instead of creating new ones.', '有用的工具应当帮助人们解决问题，而不是制造新问题。', ['A useful tool should help people', 'solve problems', 'instead of creating new ones.']],
      ['We need to think about both the benefits and the costs.', '我们需要同时考虑收益和代价。', ['We need to think about', 'both the benefits and the costs.']],

      ['The benefits of economic growth are not shared equally by everyone.', '经济增长的成果并未被每个人平等分享。', ['The benefits of economic growth', 'are not shared equally', 'by everyone.']],
      ['Some workers receive higher pay because their skills are in great demand.', '有些工人收入更高，因为他们的技能需求很大。', ['Some workers receive higher pay', 'because their skills', 'are in great demand.']],
      ['Many families still find it difficult to pay for basic needs.', '许多家庭仍觉得支付基本生活需要很困难。', ['Many families still find it difficult', 'to pay for basic needs.']],
      ['The gap between rich and poor has become wider in recent years.', '近年来贫富差距进一步扩大。', ['The gap between rich and poor', 'has become wider', 'in recent years.']],
      ['Equal access to education can give young people more control over their future.', '平等的教育机会能让年轻人更好地掌控未来。', ['Equal access to education', 'can give young people', 'more control over their future.']],
      ['Public policy should protect people who have fewer chances to find good work.', '公共政策应保护那些更难找到好工作的人。', ['Public policy should protect people', 'who have fewer chances', 'to find good work.']],
      ['A community becomes stronger when its members are willing to help each other.', '当社区成员愿意互相帮助时，社区会变得更强大。', ['A community becomes stronger', 'when its members are willing', 'to help each other.']],
      ['People often judge an idea by asking whether it works in real life.', '人们通常通过询问它在现实中是否有效来评判一个想法。', ['People often judge an idea', 'by asking whether it works', 'in real life.']],

      ["Although incomes have increased, the money in people's hands may buy less.", '虽然收入增加了，但人们手里的钱可能买到的东西更少。', ['Although incomes have increased,', "the money in people's hands", 'may buy less.']],
      ['Prices rise when the supply of goods cannot meet the demand.', '当商品供应无法满足需求时，价格就会上涨。', ['Prices rise', 'when the supply of goods', 'cannot meet the demand.']],
      ['Many people worked longer because their pay did not buy as much as before.', '许多人工作更久，因为工资能买到的东西不如以前多。', ['Many people worked longer', 'because their pay did not buy', 'as much as before.']],
      ['The cost of housing has risen sharply in many large cities.', '许多大城市的住房成本急剧上升。', ['The cost of housing', 'has risen sharply', 'in many large cities.']],
      ['If people spend more than they earn, they may face serious financial problems.', '如果人们花得比赚得多，就可能面临严重的财务问题。', ['If people spend more than they earn,', 'they may face', 'serious financial problems.']],
      ['Better transport can reduce the time people spend on the road each day.', '更好的交通可以减少人们每天在路上的时间。', ['Better transport can reduce the time', 'people spend on the road', 'each day.']],
      ['Small changes in daily habits can lead to a much healthier life.', '日常习惯的小改变可以带来更健康的生活。', ['Small changes in daily habits', 'can lead to', 'a much healthier life.']],
      ['The problem was not caused by one person but by several poor decisions.', '这个问题不是一个人造成的，而是一系列糟糕决定造成的。', ['The problem was not caused', 'by one person', 'but by several poor decisions.']],

      ['It is often easier to explain a problem than to find a fair solution.', '解释一个问题往往比找到公平的解决办法更容易。', ['It is often easier to explain a problem', 'than to find a fair solution.']],
      ['Although modern life brings many benefits, it also creates new kinds of stress.', '现代生活虽然带来许多好处，也制造了新的压力。', ['Although modern life brings many benefits,', 'it also creates', 'new kinds of stress.']],
      ['Some people prefer to work from home because it saves time and money.', '有些人更喜欢居家工作，因为这样节省时间和金钱。', ['Some people prefer to work from home', 'because it saves time and money.']],
      ['Others believe that working in an office makes communication much easier.', '另一些人认为在办公室工作能让沟通容易得多。', ['Others believe that working in an office', 'makes communication much easier.']],
      ['When people have more choices, they may find it harder to make a decision.', '当人们选择更多时，反而可能更难作决定。', ['When people have more choices,', 'they may find it harder', 'to make a decision.']],
      ['We should not accept an opinion simply because it sounds reasonable.', '我们不应仅仅因为一种观点听起来合理就接受它。', ['We should not accept an opinion', 'simply because it sounds reasonable.']],
      ['An argument becomes stronger when it is supported by reliable evidence.', '有可靠证据支持的论点会更有说服力。', ['An argument becomes stronger', 'when it is supported', 'by reliable evidence.']],
      ['Research can help us understand a social problem without giving a simple answer.', '研究能帮助我们理解社会问题，却不一定会给出简单答案。', ['Research can help us understand', 'a social problem', 'without giving a simple answer.']],

      ['Young people need more than knowledge in order to succeed in a changing world.', '年轻人在变化的世界中取得成功，需要的不只是知识。', ['Young people need more than knowledge', 'in order to succeed', 'in a changing world.']],
      ['Learning a language takes patience because progress is not always easy to see.', '学习语言需要耐心，因为进步并不总是显而易见。', ['Learning a language takes patience', 'because progress is not always', 'easy to see.']],
      ['A short review each day can make a big difference over several months.', '每天短暂复习，几个月后会产生很大差别。', ['A short review each day', 'can make a big difference', 'over several months.']],
      ['It is more useful to understand your mistakes than to hide them.', '理解自己的错误比掩盖错误更有用。', ['It is more useful', 'to understand your mistakes', 'than to hide them.']],
      ['Good learners ask questions and look for explanations when they are confused.', '优秀的学习者在困惑时会提问并寻找解释。', ['Good learners ask questions', 'and look for explanations', 'when they are confused.']],
      ['The modern workplace rewards workers who can learn new skills throughout life.', '现代职场会回报那些终生学习新技能的人。', ['The modern workplace rewards workers', 'who can learn new skills', 'throughout life.']],
      ['Career decisions should consider both personal interests and future opportunities.', '职业决定应同时考虑个人兴趣和未来机会。', ['Career decisions should consider', 'both personal interests', 'and future opportunities.']],
      ['A clear goal gives direction, but daily action is what creates real progress.', '明确目标提供方向，但真正的进步来自每天的行动。', ['A clear goal gives direction,', 'but daily action', 'is what creates real progress.']]
    ]
  };

  const levelMeta = [
    {
      id: 'L1',
      name: 'L1 单词与声音',
      shortName: '单词声音',
      defaultRate: 0.7,
      range: '1–3 个高频词或极短词块',
      description: '先把熟悉的书面词重新连到声音上。每个条目独立播放，不混入长句。'
    },
    {
      id: 'L2',
      name: 'L2 固定词块',
      shortName: '固定词块',
      defaultRate: 0.8,
      range: '3–5 个词的常用搭配',
      description: '固定练习词块内部的弱读、重音和连读，不临场改变难度。'
    },
    {
      id: 'L3',
      name: 'L3 简单句',
      shortName: '简单句',
      defaultRate: 0.9,
      range: '6–10 个词的简单句',
      description: '先逐短语听，再把短语拼成完整句，最后关掉文字复述。'
    },
    {
      id: 'L4',
      name: 'L4 连接句',
      shortName: '连接句',
      defaultRate: 1,
      range: '10–16 个词的一层连接句',
      description: '练习因果、转折、主从和时间连接，为四六级与雅思听力打底。'
    }
  ];

  const levels = levelMeta.map(function (meta) {
    const items = rawItems[meta.id];
    const units = [];
    for (let u = 0; u < 6; u += 1) {
      const unitId = meta.id + '-U' + (u + 1);
      const unitItems = [];
      for (let i = 0; i < 8; i += 1) {
        const index = u * 8 + i;
        const raw = items[index];
        const en = raw[0];
        const zh = raw[1];
        const chunks = Array.isArray(raw[2]) ? raw[2] : [en];
        unitItems.push({
          id: unitId + '-' + String(i + 1).padStart(2, '0'),
          level: meta.id,
          unitId: unitId,
          index: i,
          en: en,
          zh: zh,
          chunks: chunks,
          kind: chunks.length > 1 ? 'sentence' : (en.split(/\s+/).length <= 1 ? 'word' : 'chunk')
        });
      }
      units.push({
        id: unitId,
        level: meta.id,
        number: u + 1,
        title: unitTitles[meta.id][u],
        items: unitItems
      });
    }
    return Object.assign({}, meta, { units: units });
  });

  window.ENGLISH_STUDIO_DATA = {
    version: '1.0.0',
    contentVersion: 1,
    generatedAt: '2026-12-30',
    totalItems: 192,
    levels: levels
  };
})();
