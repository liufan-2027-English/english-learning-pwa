(function () {
  'use strict';

  const rows = [
    ['D-S001', 'I like tea.', '我喜欢喝茶。', ['喜欢', '喝茶'], 1],
    ['D-S002', 'She is ready.', '她准备好了。', ['她', '准备好'], 1],
    ['D-S003', 'We need help.', '我们需要帮忙。', ['需要', '帮忙'], 1],
    ['D-S004', 'The bus is late.', '公交车晚点了。', ['公交车', '晚点'], 1],
    ['D-S005', 'He works here.', '他在这里上班。', ['这里', '上班'], 1],
    ['D-S006', 'This soup is hot.', '这汤很烫。', ['汤', '烫'], 1],
    ['D-S007', 'My phone is dead.', '我手机没电了。', ['手机', '没电'], 1],
    ['D-S008', 'They live nearby.', '他们住在附近。', ['住', '附近'], 1],
    ['D-S009', 'Please sit down.', '请坐。', ['请坐'], 1],
    ['D-S010', 'Dinner is ready.', '晚饭好了。', ['晚饭', '好了'], 1],

    ['D-S011', 'I am almost ready.', '我快准备好了。', ['快', '准备好'], 2],
    ['D-S012', 'She looks very tired.', '她看起来特别累。', ['看起来', '累'], 2],
    ['D-S013', 'We should leave now.', '我们现在得走了。', ['现在', '走'], 2],
    ['D-S014', 'The meeting starts soon.', '会议马上开始。', ['会议', '马上开始'], 2],
    ['D-S015', 'He forgot my name.', '他忘了我的名字。', ['忘了', '名字'], 2],
    ['D-S016', 'This coffee tastes good.', '这咖啡挺好喝。', ['咖啡', '好喝'], 2],
    ['D-S017', 'My plans changed again.', '我的计划又变了。', ['计划', '变了'], 2],
    ['D-S018', 'They arrived this morning.', '他们今天早上到的。', ['今天早上', '到'], 2],
    ['D-S019', 'I can help you.', '我可以帮你。', ['可以', '帮你'], 2],
    ['D-S020', "Let's take a short break.", '我们歇一会儿吧。', ['歇', '一会儿'], 2],

    ['D-S021', 'I usually walk to school every morning.', '我一般每天早上走路去学校。', ['一般', '走路', '学校'], 3],
    ['D-S022', 'She wants to learn how to cook.', '她想学做饭。', ['想学', '做饭'], 3],
    ['D-S023', 'We had a long talk after dinner.', '晚饭后我们聊了很久。', ['晚饭后', '聊', '很久'], 3],
    ['D-S024', 'My brother works in a small shop.', '我哥在一家小店上班。', ['哥', '小店', '上班'], 3],
    ['D-S025', 'Please tell me what happened last night.', '跟我说说昨晚发生了什么。', ['昨晚', '发生', '什么'], 3],
    ['D-S026', 'I forgot to bring my umbrella today.', '我今天忘带伞了。', ['忘带', '伞'], 3],
    ['D-S027', 'This movie was better than I expected.', '这部电影比我预想的好。', ['电影', '比预想', '好'], 3],
    ['D-S028', 'We need to finish the work before Friday.', '我们得在周五前把活干完。', ['周五前', '活', '干完'], 3],
    ['D-S029', 'He asked me to wait outside.', '他让我在外面等。', ['让我', '外面', '等'], 3],
    ['D-S030', 'The train leaves at eight tomorrow morning.', '火车明天早上八点开。', ['火车', '明天早上', '八点'], 3],

    ['D-S031', 'I thought you had already gone home.', '我以为你已经回家了。', ['以为', '已经', '回家'], 4],
    ['D-S032', 'We decided to eat out instead of cooking.', '我们决定出去吃，不做饭了。', ['出去吃', '不做饭'], 4],
    ['D-S033', 'She is looking for a quieter place to study.', '她在找一个更安静的地方学习。', ['找', '安静', '学习'], 4],
    ['D-S034', 'The shop was closed, so we went somewhere else.', '店关门了，我们就去了别处。', ['店', '关门', '别处'], 4],
    ['D-S035', 'I need a few more minutes to finish this.', '我还得几分钟才能弄完。', ['还得', '几分钟', '弄完'], 4],
    ['D-S036', 'He did not answer, so I sent another message.', '他没回，所以我又发了一条。', ['没回', '又发', '一条'], 4],
    ['D-S037', 'We usually take a walk after we finish dinner.', '我们吃完晚饭后一般会去走走。', ['吃完晚饭', '一般', '走走'], 4],
    ['D-S038', 'My friend said the new restaurant was worth trying.', '我朋友说那家新店值得试试。', ['朋友', '新店', '值得试试'], 4],
    ['D-S039', 'Please send me the address before I leave home.', '我出门前把地址发给我。', ['出门前', '地址', '发给我'], 4],
    ['D-S040', 'It started raining just as we got outside.', '我们刚出去就开始下雨了。', ['刚出去', '开始下雨'], 4],

    ['D-S041', 'Although I was tired, I stayed until the work was done.', '我虽然很累，还是留到把活干完。', ['虽然', '累', '留到', '干完'], 5],
    ['D-S042', 'I wanted to call you, but my phone had no power.', '我本来想打给你，可手机没电了。', ['本来想', '打给你', '手机', '没电'], 5],
    ['D-S043', 'If you leave now, you will probably get there on time.', '你现在走，多半能准时到。', ['现在走', '多半', '准时到'], 5],
    ['D-S044', 'The book was easier to understand after I read the notes.', '看完笔记以后，这本书就好懂多了。', ['笔记', '书', '好懂'], 5],
    ['D-S045', 'We did not go out because the rain was too heavy.', '雨太大了，所以我们没出去。', ['雨太大', '没出去'], 5],
    ['D-S046', 'She spoke slowly so that everyone could follow her.', '她说得很慢，大家都能跟上。', ['说得很慢', '大家', '跟上'], 5],
    ['D-S047', 'I have not seen him since he moved to another city.', '他搬到别的城市后，我就没见过他。', ['搬', '别的城市', '没见过'], 5],
    ['D-S048', 'The more I practice, the easier the sentences become.', '练得越多，句子就越轻松。', ['练得越多', '句子', '越轻松'], 5],
    ['D-S049', 'Please let me know when you have time to talk.', '你有空聊的时候告诉我一声。', ['有空', '聊', '告诉我'], 5],
    ['D-S050', 'I forgot where I put the key, so I had to wait outside.', '我忘了钥匙放哪儿，只好在外面等。', ['忘了', '钥匙', '放哪儿', '外面等'], 5],

    ['D-S051', 'Because the meeting ran late, I missed the last bus home.', '会议拖得太晚，我错过了回家的末班车。', ['会议', '太晚', '错过', '末班车'], 6],
    ['D-S052', 'If we start early enough, we can finish everything before lunch.', '如果开始得够早，午饭前就能全部弄完。', ['开始', '够早', '午饭前', '全部弄完'], 6],
    ['D-S053', 'I was about to leave when my friend called and asked for help.', '我刚要走，朋友就打电话来让我帮忙。', ['刚要走', '朋友', '打电话', '帮忙'], 6],
    ['D-S054', 'The article explains why people find it hard to change their habits.', '这篇文章讲了人们为什么很难改掉习惯。', ['文章', '为什么', '很难', '改掉习惯'], 6],
    ['D-S055', 'Although the plan sounded simple, it took us much longer than expected.', '这个计划听着简单，做起来却比想的久很多。', ['计划', '听着简单', '比想的', '久很多'], 6],
    ['D-S056', 'He kept practicing every day, and his pronunciation became much clearer.', '他每天坚持练，发音也变得清楚多了。', ['坚持练', '每天', '发音', '清楚多了'], 6],
    ['D-S057', 'We had to change our route because part of the road was closed.', '有一段路封了，我们只好换路线。', ['有一段路', '封了', '只好', '换路线'], 6],
    ['D-S058', 'The longer we waited, the more worried everyone became.', '我们等得越久，大家就越担心。', ['等得越久', '大家', '越担心'], 6],
    ['D-S059', 'I did not realize how much time the task would take until I started.', '开始做了以后，我才发现这件事要花这么多时间。', ['开始做', '才发现', '花', '这么多时间'], 6],
    ['D-S060', 'She asked whether we could meet after work to discuss the problem.', '她问我们下班后能不能见一面，聊聊这个问题。', ['下班后', '见一面', '聊聊', '问题'], 6]
  ];

  window.ENGLISH_STUDIO_DAILY_SENTENCES = {
    version: '1.0.0',
    items: rows.map(function (row, index) {
      return {
        id: row[0],
        en: row[1],
        zh: row[2],
        keywords: row[3],
        stage: row[4],
        order: index,
        wordCount: row[1].split(/\s+/).length
      };
    })
  };
})();
