---
title: 厨房水槽测试
tags: [测试, Markdown, 往返保真]
created: 2026-12-09
review: true
---

# 一级标题：厨房水槽

这是一段普通中文文字，包含**粗体**、*斜体*、~~删除线~~、`行内代码`，以及一个 [[双链笔记]] 和带别名的 [[卡片盒笔记|卡片盒]]。链接：[Milkdown](https://milkdown.dev) 与裸链接 <https://commonmark.org>。

## 二级标题：列表

- 无序项 A
- 无序项 B
  - 嵌套项 B1
  - 嵌套项 B2
    - 三层嵌套 B2a
- 无序项 C

1. 有序项一
2. 有序项二
   1. 嵌套有序 2.1
   2. 嵌套有序 2.2

- [ ] 待办：整理复习计划
- [x] 已办：写完 M0 测试

## 三级标题：引用与代码

> 引用第一段。
>
> > 嵌套引用。
>
> 引用里的 **粗体** 与 [[引用中的双链]]。

```js
function stability(elapsedDays, s) {
  return Math.exp(-elapsedDays / s);
}
```

```python
def retention(t, s):
    return math.exp(-t / s)
```

```
没有语言标注的代码块
第二行
```

## 四级标题：表格

| 左对齐 | 居中 | 右对齐 |
| :--- | :---: | ---: |
| 记忆曲线 | FSRS | 90% |
| 间隔 | 1 天 | 3 天 |
| 中文单元格 | 混排 English | 12345 |

## 五级标题：分隔线与图片

---

![示例图片](assets/example.png)

![带标题的图片](assets/example.png "图片标题")

## 六级标题：数学与脚注

行内公式 $R(t) = e^{-t/S}$，块级公式：

$$
S' = S \cdot \left(1 + e^{w_1} \cdot (11 - D) \cdot S^{-w_2} \cdot (e^{w_3 (1 - R)} - 1)\right)
$$

脚注引用[^1]，以及另一个[^note]。

[^1]: 第一个脚注的内容。
[^note]: 第二个脚注的内容。

## 其他

- 转义字符：\*不是斜体\*，\[不是链接\]，1\. 不是列表
- 硬换行（反斜杠）\
  下一行
- Emoji：🧠 📚 ✅
- 中英混排：Markdown 编辑器 WYSIWYG 体验 2026 年
- 特殊符号：<、>、&、"、'、——、……
