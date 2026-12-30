// 两次递归调用分别求出左右子问题
int fib(int n) {
    if (n < 2) return n;
    int left = fib(n - 1);
    int right = fib(n - 2);
    return left + right;
}

int main() {
    int answer = fib(6);
    print(answer);
    return answer;
}
