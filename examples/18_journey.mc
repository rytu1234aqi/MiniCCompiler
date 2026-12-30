// 修改 x 的初值，观察 && 的右侧是否执行
int x = 0;
int score = 1;
if (x != 0 && 12 / x > 2) {
    int bonus = 3 * 4;
    score += bonus;
} else {
    score += 2;
}
print(score);
