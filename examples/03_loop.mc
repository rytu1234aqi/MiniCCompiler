// 计算 1 到 10 的累加和
int n = 10;
int i = 1;
int sum = 0;

while (i <= n) {
    sum = sum + i;
    i = i + 1;
}

// 根据结果选择分支
bool passed = sum > 50;
if (passed) {
    sum = sum * 2;
} else {
    sum = 0;
}
