// 循环求和 · 1 + 2 + ... + 10
int limit = 2 * 5;
int i = 1;
int sum = 0;

while (i <= limit) {
    sum = sum + i;
    i = i + 1;
}

// 验证累加结果
bool correct = sum == 55;
