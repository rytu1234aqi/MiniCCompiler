// 选择「双后端模式」，对照 TAC、汇编和机器码
int compute(int x, int y) {
    int sum = x + y;
    int product = sum * 3;
    int quotient = product / y;
    int remainder = product % y;
    return product + quotient + remainder;
}

int main() {
    int answer = compute(2, 3);
    print(answer);
    print(answer == 20);
    return answer;
}
